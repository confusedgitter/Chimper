import { useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Download, HardDrive, Upload } from 'lucide-react'
import { BackupError, parseBackup, type ParsedBackup } from '../db/backupSchema'
import { refreshSeenMarker } from '../db/health'
import { db } from '../db/schema'
import { shareOrDownload } from '../lib/download'
import { applyRestore, previewRestore, RestoreError, type RestorePreview } from '../sync/restore'
import { exportLocal, SYNCED_TABLES, setMeta } from '../sync/engine'
import { useSettings } from '../stores/settings'
import { useStorage } from '../stores/storage'
import { Button, Glass } from '../design/ui'

const mb = (n?: number) => (n === undefined ? 'unknown' : `${(n / 1024 / 1024).toFixed(1)} MB`)
const ago = (t: number | undefined, now: number) => {
  if (!t) return 'never'
  const d = Math.floor((now - t) / 86_400_000)
  return d <= 0 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`
}

export function DataPanel() {
  const { persisted, usage, quota, lastExportedAt, refresh, requestPersist } = useStorage()
  const pending = useLiveQuery(() => db.syncQueue.count(), [], 0)
  const [now] = useState(() => Date.now())
  const file = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState<string | null>(null)
  const [parsed, setParsed] = useState<ParsedBackup | null>(null), [preview, setPreview] = useState<RestorePreview | null>(null)
  const [confirmForeign, setConfirmForeign] = useState(false)

  const doExport = async () => {
    setBusy(true); setMsg(null)
    try {
      const how = await shareOrDownload(await exportLocal())
      if (how === 'cancelled') setMsg('Export cancelled. Nothing was saved.')
      else { await setMeta('lastExportedAt', Date.now()); await refresh(); setMsg(how === 'shared' ? 'Backup shared.' : 'Backup downloaded. Keep it somewhere safe: it is not encrypted.') }
    } catch (e) { setMsg(`Export failed: ${(e as Error).message}`) } finally { setBusy(false) }
  }

  const pick = async (f?: File) => {
    setMsg(null); setParsed(null); setPreview(null); setConfirmForeign(false)
    if (!f) return
    setBusy(true)
    try {
      const p = await parseBackup(await f.text(), { knownTables: SYNCED_TABLES, dbVersion: db.verno })
      setParsed(p); setPreview(await previewRestore(p))
    } catch (e) { setMsg(e instanceof BackupError ? e.message : `Couldn’t read that file: ${(e as Error).message}`) } finally { setBusy(false); if (file.current) file.current.value = '' }
  }

  const confirm = async () => {
    if (!parsed) return
    setBusy(true); setMsg(null)
    try {
      const r = await applyRestore(parsed, { allowForeignAccount: confirmForeign })
      await useSettings.getState().hydrate(); refreshSeenMarker(); await refresh()
      setMsg(r.added + r.updated === 0 ? 'Nothing to restore: this device already has everything in the backup, or newer.' : `Restored ${r.added} new and ${r.updated} updated records (${r.skipped} skipped). A safety copy of the previous data was saved in Local backups.`)
      setParsed(null); setPreview(null)
    } catch (e) { setMsg(e instanceof RestoreError ? e.message : `Restore failed and nothing was changed: ${(e as Error).message}`) } finally { setBusy(false) }
  }

  const stale = (!lastExportedAt || now - lastExportedAt > 30 * 86_400_000) && pending > 0
  return (
    <div id="data" className="mb-6">
      <h2 className="mb-2 text-sm text-ink-dim">Data &amp; backup</h2>
      <Glass className="flex flex-col gap-3 p-4">
        <div className="flex items-start gap-2 text-sm"><HardDrive size={18} className="mt-0.5 shrink-0 text-accent" />
          <div className="min-w-0 text-ink-dim">
            Storage: {persisted === undefined ? 'persistence unknown' : persisted ? 'persistent' : 'not persistent (the browser may clear it under pressure)'} · {mb(usage)} used{quota ? ` of ${mb(quota)}` : ''}<br />
            Last backup: {ago(lastExportedAt, now)} · {pending} change(s) not yet synced
            {stale && <div className="text-accent">It’s been a while. Export a backup so a storage clear can’t cost you data.</div>}
          </div></div>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" disabled={busy} onClick={() => void doExport()}><Download size={16} /> Export backup</Button>
          <Button disabled={busy} onClick={() => file.current?.click()}><Upload size={16} /> Import backup</Button>
          {persisted === false && <Button disabled={busy} onClick={() => void requestPersist()}>Ask for persistent storage</Button>}
          <input ref={file} type="file" accept="application/json,.json" className="hidden" onChange={(e) => void pick(e.target.files?.[0])} />
        </div>
        {msg && <p role="status" className="text-sm text-ink-dim">{msg}</p>}
        {preview && parsed && (
          <div className="rounded-2xl bg-white/6 p-3 text-sm">
            <div className="mb-1 font-medium">Restore preview (merge only, nothing is deleted)</div>
            <p className="text-ink-dim">{preview.add} to add · {preview.update} newer than this device · {preview.skip} already here or older{preview.invalid ? ` · ${preview.invalid} skipped as invalid` : ''}
              {preview.ignoredTables.length ? ` · ${preview.ignoredTables.length} unknown table(s) ignored` : ''}</p>
            <p className="text-xs text-ink-faint">{preview.checksumVerified ? 'Integrity check passed (this detects damage, not who made the file).' : 'This file has no integrity checksum.'}{parsed.exportedAt ? ` Made ${new Date(parsed.exportedAt).toLocaleString()}.` : ''}</p>
            <ul className="mt-1 text-xs text-ink-dim">{Object.entries(preview.byTable).filter(([, c]) => c.add + c.update).map(([t, c]) => <li key={t}>{t}: +{c.add} new, {c.update} updated</li>)}</ul>
            {preview.issues.length > 0 && <details className="mt-1 text-xs text-ink-faint"><summary>Show skipped records</summary>{preview.issues.slice(0, 10).map((i, n) => <div key={n}>{i.table}{i.id ? `/${i.id}` : ''}: {i.reason}</div>)}{preview.issues.length > 10 && <div>…and {preview.issues.length - 10} more</div>}</details>}
            {preview.foreignAccount && (
              <label className="mt-2 flex items-start gap-2 text-xs"><input type="checkbox" checked={confirmForeign} onChange={(e) => setConfirmForeign(e.target.checked)} className="mt-0.5" />
                <span>This backup is from {preview.backupEmail ?? 'a different account'}, but this device is linked to {preview.boundEmail ?? 'another account'}. I understand its data will be added to and synced into the current account.</span></label>)}
            <div className="mt-3 flex flex-wrap gap-2">
              <Button variant="primary" disabled={busy || (preview.add + preview.update === 0) || (preview.foreignAccount && !confirmForeign)} onClick={() => void confirm()}>Restore (merge)</Button>
              <Button disabled={busy} onClick={() => { setParsed(null); setPreview(null) }}>Cancel</Button>
            </div>
          </div>
        )}
        <p className="text-xs text-ink-faint">Backups are plain JSON and include everything on this device, including finance data. Store them privately. Restoring only adds or updates records, and first saves a safety copy of your current data on this device.</p>
      </Glass>
    </div>
  )
}
