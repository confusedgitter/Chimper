import { saveSnapshot } from '../db/backup'
import type { BackupRecord, ParsedBackup } from '../db/backupSchema'
import { emitLocalChange } from '../db/events'
import { readOwner, userWrite } from '../db/owner'
import { db, type SyncFields } from '../db/schema'
import { exportLocal, getMeta, SYNCED_TABLES, toData } from './engine'

/**
 * Restore is MERGE-ONLY: it never deletes a record and never overwrites a newer local one. For each backup record:
 *  - no local record            -> add
 *  - backup strictly newer      -> update (the displaced local version is saved to `conflicts` first)
 *  - local newer or equal       -> skip
 * Applied records are marked dirty and queued, so normal sync (and the server's conflict rules) arbitrate afterwards.
 */
type Rec = SyncFields & Record<string, unknown>
const table = (name: string) => db.table<Rec, string>(name)

export type Decision = 'add' | 'update' | 'skip'
export const decide = (local: Rec | undefined, incoming: BackupRecord): Decision =>
  !local ? 'add' : incoming.updatedAt > local.updatedAt ? 'update' : 'skip'

export interface TableCounts { add: number; update: number; skip: number }
export interface RestorePreview {
  byTable: Record<string, TableCounts>
  add: number; update: number; skip: number
  invalid: number; ignoredTables: string[]; issues: ParsedBackup['issues']
  /** The backup belongs to a different account than the one this device is bound to. Needs explicit confirmation. */
  foreignAccount: boolean; backupEmail?: string; boundEmail?: string
  checksumVerified: boolean
}
export interface RestoreResult { added: number; updated: number; skipped: number; snapshotId?: number }
export class RestoreError extends Error {}

const tablesOf = (b: ParsedBackup) => (SYNCED_TABLES as readonly string[]).filter((t) => b.tables[t]?.length)

async function ownership(b: ParsedBackup) {
  const bound = await getMeta<string>('syncUserId')
  return { foreign: !!(b.userId && bound && b.userId !== bound), boundEmail: await getMeta<string>('syncUserEmail') }
}

/** Read-only: what a restore would do right now. */
export async function previewRestore(b: ParsedBackup): Promise<RestorePreview> {
  const byTable: Record<string, TableCounts> = {}
  let add = 0, update = 0, skip = 0
  for (const t of tablesOf(b)) {
    const rows = b.tables[t], locals = await table(t).bulkGet(rows.map((r) => r.id))
    const c = (byTable[t] = { add: 0, update: 0, skip: 0 })
    rows.forEach((r, i) => { c[decide(locals[i], r)]++ })
    add += c.add; update += c.update; skip += c.skip
  }
  const o = await ownership(b)
  return { byTable, add, update, skip, invalid: b.issues.length, ignoredTables: b.ignoredTables, issues: b.issues,
    foreignAccount: o.foreign, backupEmail: b.email, boundEmail: o.boundEmail, checksumVerified: b.checksumVerified }
}

export interface ApplyOptions { /** Must be true to restore a backup that belongs to a different bound account. */ allowForeignAccount?: boolean }

/**
 * Saves a safety snapshot of the current local data (separate `chimper-backups` DB), then applies the merge in ONE
 * transaction (all-or-nothing). Decisions are re-made inside the transaction against the live data. If nothing would change,
 * nothing is written (not even a snapshot).
 */
export async function applyRestore(b: ParsedBackup, opts: ApplyOptions = {}): Promise<RestoreResult> {
  const owner = await readOwner()
  const pre = await previewRestore(b)
  if (pre.foreignAccount && !opts.allowForeignAccount) throw new RestoreError('This backup belongs to a different account than the one signed in on this device. Confirm explicitly to restore it into the current account.')
  if (pre.add + pre.update === 0) return { added: 0, updated: 0, skipped: pre.skip }

  // Never mutate without a snapshot: if this fails, the restore is aborted untouched.
  const cur = await exportLocal()
  const snapshotId = await saveSnapshot({ createdAt: Date.now(), reason: 'pre-restore', userId: cur.userId, email: cur.email, unsynced: cur.pendingQueue.length, payload: cur })

  const now = Date.now()
  const result: RestoreResult = { added: 0, updated: 0, skipped: 0, snapshotId: snapshotId as number }
  const names = tablesOf(b)
  await userWrite([...names.map(table), db.syncQueue, db.conflicts], async () => {
    const current = await readOwner() // the preview and ownership confirmation above were for this owner only
    if (current.userId !== owner.userId || current.epoch !== owner.epoch) throw new RestoreError('The account on this device changed. Nothing was restored.')
    for (const t of names) {
      const rows = b.tables[t], locals = await table(t).bulkGet(rows.map((r) => r.id))
      for (let i = 0; i < rows.length; i++) {
        const incoming = rows[i], local = locals[i], d = decide(local, incoming)
        if (d === 'skip') { result.skipped++; continue }
        if (local) await db.conflicts.add({ table: t, recordId: local.id, data: toData(local), updatedAt: local.updatedAt, deletedAt: local.deletedAt, at: now })
        const { dirty: _d, rev: _r, ...body } = incoming as Record<string, unknown>
        await table(t).put({ ...body, id: incoming.id, userId: local?.userId, dirty: 1, rev: local?.rev,
          version: Math.max(incoming.version, (local?.version ?? 0) + 1) } as unknown as Rec)
        await db.syncQueue.where('[table+recordId]').equals([t, incoming.id]).delete()
        await db.syncQueue.add({ table: t, recordId: incoming.id, op: 'put', createdAt: now })
        result[d === 'add' ? 'added' : 'updated']++
      }
    }
  })
  emitLocalChange()
  return result
}
