import { useEffect, useState } from 'react'
import { AlertTriangle, Download, RefreshCw } from 'lucide-react'
import { listSnapshots, type Snapshot } from '../db/backup'
import { downloadJson } from '../lib/download'
import { useStorage } from '../stores/storage'
import { Button, Glass } from '../design/ui'

const TITLES = { unavailable: 'Storage is unavailable', blocked: 'Update waiting', version: 'Newer data found', quota: 'Storage is full', closed: 'Database closed', unknown: 'Chimper couldn’t open its data' } as const

/** Shown instead of a blank page when IndexedDB cannot be opened. Nothing is deleted or reset by anything on this screen. */
export function StorageErrorScreen({ onRetry }: { onRetry: () => void }) {
  const failure = useStorage((s) => s.openFailure)
  const [snaps, setSnaps] = useState<Snapshot[]>([])
  useEffect(() => { listSnapshots().then(setSnaps).catch(() => setSnaps([])) }, [])
  if (!failure) return null
  return (
    <div className="bg-aurora flex min-h-full items-center justify-center p-4 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
      <Glass role="alert" className="w-full max-w-md p-5">
        <div className="mb-2 flex items-center gap-2"><AlertTriangle className="text-accent" size={20} /><h1 className="text-lg font-semibold">{TITLES[failure.kind]}</h1></div>
        <p className="mb-2 text-sm text-ink-dim">{failure.message}</p>
        <p className="mb-4 text-xs text-ink-faint">Your data has not been changed or deleted. If you’re in a private window, open Chimper in a normal one. If storage is full, free some space and retry. Details: {failure.kind}.</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" onClick={onRetry}><RefreshCw size={16} /> Try again</Button>
          <Button onClick={() => window.location.reload()}>Reload page</Button>
        </div>
        {snaps.length > 0 && (
          <div className="mt-4 border-t border-white/10 pt-3">
            <h2 className="mb-1 text-xs tracking-wider text-ink-faint uppercase">Saved local backups</h2>
            {snaps.map((b) => (
              <div key={b.id} className="flex items-center justify-between gap-2 py-1 text-sm">
                <span className="min-w-0 truncate">{b.reason} · {new Date(b.createdAt).toLocaleString()}</span>
                <Button onClick={() => downloadJson(b.payload)}><Download size={16} /> Download</Button>
              </div>
            ))}
          </div>
        )}
      </Glass>
    </div>
  )
}
