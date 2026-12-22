import { db, type SyncFields } from '../db/schema'
import { AuthError, type Remote, type RemoteRow } from './remote'

/** Dexie tables that sync. Add module tables here as they are created. */
export const SYNCED_TABLES = ['settings'] as const

export type SyncPhase = 'idle' | 'syncing' | 'offline' | 'error' | 'auth'
export interface SyncResult { phase: SyncPhase; pushed: number; pulled: number; conflicts: number; error?: string; changedTables: string[] }

type Rec = SyncFields & Record<string, unknown>
const STRIP = new Set(['id', 'userId', 'updatedAt', 'deletedAt', 'dirty', 'rev'])
const table = (name: string) => db.table<Rec, string>(name)
const toData = (r: Rec) => Object.fromEntries(Object.entries(r).filter(([k]) => !STRIP.has(k)))

export async function getMeta<T>(key: string): Promise<T | undefined> { return (await db.meta.get(key))?.value as T | undefined }
export const setMeta = (key: string, value: unknown) => db.meta.put({ key, value })

export async function deviceId(): Promise<string> {
  let id = await getMeta<string>('deviceId')
  if (!id) { id = crypto.randomUUID(); await setMeta('deviceId', id) }
  return id
}

/**
 * Binds local data to the signed-in user. First sign-in on a device uploads existing local data.
 * Signing in as a different user than last time clears the previous user's local copy first
 * (it already lives on the server), so data never leaks across accounts.
 */
export async function bindUser(userId: string): Promise<void> {
  const prev = await getMeta<string>('syncUserId')
  if (prev === userId) return
  if (prev) {
    await db.transaction('rw', [...SYNCED_TABLES.map(table), db.syncQueue, db.conflicts, db.meta], async () => {
      for (const t of SYNCED_TABLES) await table(t).clear()
      await db.syncQueue.clear(); await db.conflicts.clear(); await db.meta.delete('cursor')
    })
  } else {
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
  }
  await setMeta('syncUserId', userId)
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
        if (r.phase !== 'idle') break
      } while (again)
      return total
    } finally { running = null }
  })()
  return running
}

async function pass(remote: Remote): Promise<SyncResult> {
  const out: SyncResult = { phase: 'idle', pushed: 0, pulled: 0, conflicts: 0, changedTables: [] }
  try {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return { ...out, phase: 'offline' }
    const dev = await deviceId()
    await push(remote, dev, out)
    await pull(remote, out)
    await setMeta('lastSyncedAt', Date.now())
    return out
  } catch (e) {
    if (e instanceof AuthError) return { ...out, phase: 'auth', error: e.message }
    const offline = e instanceof TypeError || (typeof navigator !== 'undefined' && navigator.onLine === false)
    return { ...out, phase: offline ? 'offline' : 'error', error: (e as Error).message }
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
      if (res.status === 'lost') {
        // Server version is newer: keep our losing copy for recovery and adopt the server's.
        out.conflicts++
        await db.conflicts.add({ table: op.table, recordId: rec.id, data: toData(rec), updatedAt: rec.updatedAt, deletedAt: rec.deletedAt, at: Date.now() })
        await applyRemote(op.table, res.row)
        out.changedTables.push(op.table)
        await db.syncQueue.where('[table+recordId]').equals([op.table, rec.id]).delete()
      } else if (changedMeanwhile) {
        // Edited again while pushing: record the new server rev, keep it dirty and queued (queue entry was re-added by the writer).
        if (cur) await table(op.table).update(rec.id, { rev: res.row.rev })
        await db.syncQueue.delete(op.seq!)
        if (cur && !(await db.syncQueue.where('[table+recordId]').equals([op.table, rec.id]).count()))
          await db.syncQueue.add({ table: op.table, recordId: rec.id, op: 'put', createdAt: Date.now() })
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
