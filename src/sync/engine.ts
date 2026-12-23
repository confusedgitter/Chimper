import { saveSnapshot, type LocalExport } from '../db/backup'
import { checksumOf, countsOf } from '../db/backupSchema'
import { db, type SyncFields } from '../db/schema'
import { classifyError, phaseFor, type ErrorKind } from './errors'
import type { Remote, RemoteRow } from './remote'

/** Dexie tables that sync. Add module tables here as they are created. */
export const SYNCED_TABLES = ['settings', 'tasks', 'habits', 'habit_entries', 'goals', 'focus_sessions', 'projects', 'project_milestones', 'finance_transactions', 'finance_budgets', 'finance_savings_goals', 'finance_savings_contributions'] as const

export type SyncPhase = 'idle' | 'syncing' | 'offline' | 'error' | 'auth'
export interface SyncResult { phase: SyncPhase; pushed: number; pulled: number; conflicts: number; error?: string; errorKind?: ErrorKind; changedTables: string[] }

type Rec = SyncFields & Record<string, unknown>
const STRIP = new Set(['id', 'userId', 'updatedAt', 'deletedAt', 'dirty', 'rev'])
const table = (name: string) => db.table<Rec, string>(name)
export const toData = (r: Rec) => Object.fromEntries(Object.entries(r).filter(([k]) => !STRIP.has(k)))

export async function getMeta<T>(key: string): Promise<T | undefined> { return (await db.meta.get(key))?.value as T | undefined }
export const setMeta = (key: string, value: unknown) => db.meta.put({ key, value })

export async function deviceId(): Promise<string> {
  let id = await getMeta<string>('deviceId')
  if (!id) { id = crypto.randomUUID(); await setMeta('deviceId', id) }
  return id
}

export interface ForeignAccount { prevUserId: string; prevEmail?: string; unsynced: number }

/** Builds a full export of local synced data (plus pending queue and saved conflicts). */
export async function exportLocal(): Promise<LocalExport> {
  const tables: Record<string, unknown[]> = {}
  // One read transaction so the export is a consistent snapshot even while writes happen.
  const { queue, conflicts } = await db.transaction('r', [...SYNCED_TABLES.map(table), db.syncQueue, db.conflicts], async () => {
    for (const t of SYNCED_TABLES) tables[t] = await table(t).toArray()
    return { queue: await db.syncQueue.toArray(), conflicts: await db.conflicts.toArray() }
  })
  return {
    app: 'chimper', format: 1, exportedAt: Date.now(), userId: await getMeta<string>('syncUserId'), email: await getMeta<string>('syncUserEmail'),
    tables, pendingQueue: queue, conflicts, dbVersion: db.verno, counts: countsOf(tables), checksum: await checksumOf(tables),
  }
}
const countUnsynced = async () => { let n = 0; for (const t of SYNCED_TABLES) n += await table(t).where('dirty').equals(1).count(); return n }

/**
 * Decides how local data relates to the signed-in user. NEVER modifies or clears anything on its own:
 *  - 'ok': same user as before, or no previous owner (first link: existing local data is queued for upload)
 *  - ForeignAccount: local data belongs to a different account; sync must stay paused until the user chooses
 *    (see switchAccount).
 */
export async function bindUser(userId: string, email?: string): Promise<'ok' | ForeignAccount> {
  const prev = await getMeta<string>('syncUserId')
  if (prev === userId) { if (email) await setMeta('syncUserEmail', email); return 'ok' }
  if (prev) return { prevUserId: prev, prevEmail: await getMeta<string>('syncUserEmail'), unsynced: await countUnsynced() }
  // Fresh device-to-account link: queue everything local for upload.
  const now = Date.now()
  for (const t of SYNCED_TABLES) {
    const all = await table(t).toArray()
    await db.transaction('rw', table(t), db.syncQueue, async () => {
      for (const r of all) {
        await table(t).update(r.id, { dirty: 1 })
        await db.syncQueue.where('[table+recordId]').equals([t, r.id]).delete()
        await db.syncQueue.add({ table: t, recordId: r.id, op: 'put', createdAt: now })
      }
    })
  }
  await setMeta('syncUserId', userId); if (email) await setMeta('syncUserEmail', email)
  return 'ok'
}

/**
 * User-confirmed switch to a different account. Always preserves the previous account's local data in the
 * separate backup database first (never skipped); only then is the working copy cleared. Returns the export
 * so the UI can offer a file download too.
 */
export async function switchAccount(userId: string, email?: string): Promise<LocalExport> {
  const exp = await exportLocal()
  await saveSnapshot({ createdAt: Date.now(), reason: 'account-switch', userId: exp.userId, email: exp.email, unsynced: await countUnsynced(), payload: exp })
  await db.transaction('rw', [...SYNCED_TABLES.map(table), db.syncQueue, db.conflicts, db.meta], async () => {
    for (const t of SYNCED_TABLES) await table(t).clear()
    await db.syncQueue.clear(); await db.conflicts.clear(); await db.meta.delete('cursor'); await db.meta.delete('lastSyncedAt')
  })
  await setMeta('syncUserId', userId); if (email) await setMeta('syncUserEmail', email)
  return exp
}

let running: Promise<SyncResult> | null = null
let again = false

/** Push the queue then pull remote changes. Overlapping calls coalesce into one extra pass. */
export function syncNow(remote: Remote): Promise<SyncResult> {
  if (running) { again = true; return running }
  running = (async () => {
    let total: SyncResult = { phase: 'idle', pushed: 0, pulled: 0, conflicts: 0, changedTables: [] }
    try {
      do {
        again = false
        const r = await pass(remote)
        total = { ...total, phase: r.phase, pushed: total.pushed + r.pushed, pulled: total.pulled + r.pulled,
          conflicts: total.conflicts + r.conflicts, changedTables: [...new Set([...total.changedTables, ...r.changedTables])] }
        if (r.phase !== 'idle') { total = { ...total, error: r.error, errorKind: r.errorKind }; break } // keep why it stopped
      } while (again)
      return total
    } finally { running = null }
  })()
  return running
}

async function pass(remote: Remote): Promise<SyncResult> {
  const out: SyncResult = { phase: 'idle', pushed: 0, pulled: 0, conflicts: 0, changedTables: [] }
  try {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return { ...out, phase: 'offline', errorKind: 'network', error: 'No internet connection' }
    const dev = await deviceId()
    await push(remote, dev, out)
    await pull(remote, out)
    await setMeta('lastSyncedAt', Date.now())
    return out
  } catch (e) {
    const errorKind = classifyError(e)
    return { ...out, phase: phaseFor(errorKind), errorKind, error: e instanceof Error ? e.message : String(e) }
  }
}

async function push(remote: Remote, dev: string, out: SyncResult) {
  // Queue is processed in order; a failure stops the pass and leaves the rest queued.
  for (;;) {
    const op = await db.syncQueue.orderBy('seq').first()
    if (!op) return
    const rec = (SYNCED_TABLES as readonly string[]).includes(op.table) ? await table(op.table).get(op.recordId) : undefined
    if (!rec) { await db.syncQueue.delete(op.seq!); continue }
    const res = await remote.push({
      table: op.table, id: rec.id, data: toData(rec), updatedAt: rec.updatedAt, deletedAt: rec.deletedAt, baseRev: rec.rev,
    }, dev)
    await db.transaction('rw', table(op.table), db.syncQueue, db.conflicts, async () => {
      const cur = await table(op.table).get(op.recordId)
      const changedMeanwhile = !cur || cur.updatedAt !== rec.updatedAt || cur.version !== rec.version
      if (changedMeanwhile) {
        // Edited or deleted again while pushing: never overwrite it. It stays dirty and queued (the writer re-added the op) for its own push.
        // Accepted: record the new server rev. Lost: leave the old rev, so the server still compares the newer edit with its winner;
        // adopting the winner's rev here would make the next push overwrite that winner without saving it anywhere.
        if (cur && res.status !== 'lost') await table(op.table).update(rec.id, { rev: res.row.rev })
        await db.syncQueue.delete(op.seq!)
        if (cur && !(await db.syncQueue.where('[table+recordId]').equals([op.table, rec.id]).count()))
          await db.syncQueue.add({ table: op.table, recordId: rec.id, op: 'put', createdAt: Date.now() })
      } else if (res.status === 'lost') {
        // Server version is newer: keep our losing copy for recovery and adopt the server's.
        out.conflicts++
        await db.conflicts.add({ table: op.table, recordId: rec.id, data: toData(rec), updatedAt: rec.updatedAt, deletedAt: rec.deletedAt, at: Date.now() })
        await applyRemote(op.table, res.row)
        out.changedTables.push(op.table)
        await db.syncQueue.where('[table+recordId]').equals([op.table, rec.id]).delete()
      } else {
        await table(op.table).update(rec.id, { rev: res.row.rev, dirty: 0 })
        await db.syncQueue.delete(op.seq!)
        if (res.status === 'won') out.conflicts++
      }
    })
    out.pushed++
  }
}

async function applyRemote(tableName: string, row: RemoteRow) {
  const rec = {
    ...row.data, id: row.id, updatedAt: row.client_updated_at, deletedAt: row.deleted_at ?? undefined, rev: row.rev, dirty: 0,
  } as unknown as Rec
  await table(tableName).put(rec)
}

async function pull(remote: Remote, out: SyncResult) {
  let cursor = (await getMeta<number>('cursor')) ?? 0
  for (;;) {
    const rows = await remote.pull(cursor, 500)
    if (!rows.length) return
    for (const row of rows) {
      if (!(SYNCED_TABLES as readonly string[]).includes(row.table_name)) continue
      await db.transaction('rw', table(row.table_name), db.syncQueue, db.conflicts, async () => {
        const local = await table(row.table_name).get(row.id)
        if (local && (local.rev ?? 0) >= row.rev) return // already have it (e.g. our own push echo)
        if (local?.dirty) {
          if (local.updatedAt >= row.client_updated_at) return // ours is newer: keep dirty; push will resolve (server stores the loser)
          // Remote is newer than our unpushed edit: save ours for recovery, adopt remote, drop the queued op.
          await db.conflicts.add({ table: row.table_name, recordId: row.id, data: toData(local), updatedAt: local.updatedAt, deletedAt: local.deletedAt, at: Date.now() })
          await db.syncQueue.where('[table+recordId]').equals([row.table_name, row.id]).delete()
          out.conflicts++
        }
        await applyRemote(row.table_name, row)
        out.changedTables.push(row.table_name); out.pulled++
      })
    }
    cursor = rows[rows.length - 1].change_seq
    await setMeta('cursor', cursor)
    if (rows.length < 500) return
  }
}

/** Restore a conflict's losing version as a fresh local edit (it then syncs normally). */
export async function restoreConflict(id: number): Promise<void> {
  const c = await db.conflicts.get(id)
  if (!c) return
  const now = Date.now()
  await db.transaction('rw', table(c.table), db.syncQueue, db.conflicts, async () => {
    const prev = await table(c.table).get(c.recordId)
    await table(c.table).put({ ...c.data, id: c.recordId, createdAt: prev?.createdAt ?? now, updatedAt: now, deletedAt: c.deletedAt,
      version: (prev?.version ?? 0) + 1, dirty: 1, rev: prev?.rev } as unknown as Rec)
    await db.syncQueue.where('[table+recordId]').equals([c.table, c.recordId]).delete()
    await db.syncQueue.add({ table: c.table, recordId: c.recordId, op: 'put', createdAt: now })
    await db.conflicts.delete(id)
  })
}
export const dismissConflict = (id: number) => db.conflicts.delete(id)
