import type { Table } from 'dexie'
import { backups, saveSnapshot, type LocalExport } from '../db/backup'
import { canonicalJson, checksumOf, countsOf } from '../db/backupSchema'
import { emitLocalChange } from '../db/events'
import { activeSwitch, claimPage, pageSession, readOwner, SWITCH_LOCK, userWrite, type Owner } from '../db/owner'
import { finalizeFocus, focusSessionId, getActiveFocus } from '../db/productivityRepo'
import { db, type ActiveFocus, type FocusSessionRecord, type SyncFields, type SyncOp } from '../db/schema'
import { AccountChangedError, classifyError, isRecordError, phaseFor, type ErrorKind } from './errors'
import type { Remote, RemoteRow } from './remote'

/** Dexie tables that sync. Add module tables here as they are created. */
export const SYNCED_TABLES = ['settings', 'tasks', 'habits', 'habit_entries', 'goals', 'focus_sessions', 'projects', 'project_milestones', 'finance_transactions', 'finance_budgets', 'finance_savings_goals', 'finance_savings_contributions', 'life_entries'] as const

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

async function assertOwner(o: Owner) {
  const now = await readOwner()
  if (now.userId !== o.userId || now.epoch !== o.epoch || await activeSwitch()) throw new AccountChangedError()
}
/** The only way a sync run may write: owner check and writes share one transaction, so an account switch lands before or after, never between. */
const ownedWrite = (o: Owner, tables: Table[], fn: () => Promise<unknown>) =>
  db.transaction('rw', [...tables, db.meta], async () => { await assertOwner(o); await fn() })
const setUser = async (userId: string, email?: string) => {
  await setMeta('syncUserId', userId)
  if (email) await setMeta('syncUserEmail', email); else await db.meta.delete('syncUserEmail')
}

export interface ForeignAccount { prevUserId: string; prevEmail?: string; unsynced: number }

/** Builds a full export of local synced data (plus pending queue and saved conflicts). */
export async function exportLocal(): Promise<LocalExport> { return (await buildExport()).exp }

/**
 * `finalizeAt` is for an account switch only: the running timer, if any, is written into the export as the finished
 * session it would become at that moment, while the live timer and tables stay untouched. The session has the timer's
 * stable id, so restoring this backup after a failed switch and later finishing the same timer is one record, not two.
 * `timer` and `lastSeq` describe what was read, so the caller can tell if anything moved before it clears.
 */
async function buildExport(finalizeAt?: number): Promise<{ exp: LocalExport; timer?: ActiveFocus; lastSeq: number; extra: number }> {
  const tables: Record<string, unknown[]> = {}
  let extra = 0
  // One read transaction so the export is a consistent snapshot even while writes happen.
  const { queue, conflicts, timer } = await db.transaction('r', [...SYNCED_TABLES.map(table), db.syncQueue, db.conflicts, db.meta], async () => {
    for (const t of SYNCED_TABLES) tables[t] = await table(t).toArray()
    const queue = await db.syncQueue.toArray(), timer = finalizeAt === undefined ? undefined : await getActiveFocus()
    return { queue, conflicts: await db.conflicts.toArray(), timer }
  })
  const lastSeq = (queue.at(-1) as SyncOp | undefined)?.seq ?? 0
  const pending: unknown[] = [...queue]
  const session = timer && finalizeAt !== undefined ? finalizeFocus(timer, finalizeAt, (tables.focus_sessions as FocusSessionRecord[]).find((r) => r.id === focusSessionId(timer))) : undefined
  if (session) {
    tables.focus_sessions = [...(tables.focus_sessions as FocusSessionRecord[]).filter((r) => r.id !== session.id), session]
    pending.push({ table: 'focus_sessions', recordId: session.id, op: 'put', createdAt: finalizeAt })
    extra = 1
  }
  const exp: LocalExport = {
    app: 'chimper', format: 1, exportedAt: Date.now(), userId: await getMeta<string>('syncUserId'), email: await getMeta<string>('syncUserEmail'),
    tables, pendingQueue: pending, conflicts, dbVersion: db.verno, counts: countsOf(tables), checksum: await checksumOf(tables),
  }
  return { exp, timer, lastSeq, extra }
}
const countUnsynced = async () => { let n = 0; for (const t of SYNCED_TABLES) n += await table(t).where('dirty').equals(1).count(); return n }

/**
 * Decides how local data relates to the signed-in user. NEVER modifies or clears anything on its own:
 *  - 'ok': same user as before, or no previous owner (first link: existing local data is queued for upload)
 *  - ForeignAccount: local data belongs to a different account; sync must stay paused until the user chooses
 *    (see switchAccount).
 */
export async function bindUser(userId: string, email?: string): Promise<'ok' | ForeignAccount> {
  const result = await db.transaction('rw', [...SYNCED_TABLES.map(table), db.syncQueue, db.meta], async (): Promise<'ok' | ForeignAccount> => {
    const prev = await getMeta<string>('syncUserId')
    if (prev === userId) { if (email) await setMeta('syncUserEmail', email); return 'ok' }
    if (prev) return { prevUserId: prev, prevEmail: await getMeta<string>('syncUserEmail'), unsynced: await countUnsynced() }
    // Fresh device-to-account link: queue everything local for upload.
    const now = Date.now()
    for (const t of SYNCED_TABLES) for (const r of await table(t).toArray()) {
      await table(t).update(r.id, { dirty: 1 })
      await db.syncQueue.where('[table+recordId]').equals([t, r.id]).delete()
      await db.syncQueue.add({ table: t, recordId: r.id, op: 'put', createdAt: now })
    }
    await setUser(userId, email) // the data itself is unchanged, so the epoch stays
    return 'ok'
  })
  if (result === 'ok') await claimPage(userId)
  return result
}

/** Reads the stored snapshot back: nothing is cleared on the strength of a write that did not keep everything. */
async function verifySnapshot(id: number, exp: LocalExport) {
  const p = (await backups.snapshots.get(id))?.payload
  const same = (a: unknown, b: unknown) => canonicalJson(a) === canonicalJson(b)
  if (!p || p.userId !== exp.userId || p.checksum !== exp.checksum || await checksumOf(p.tables) !== exp.checksum
    || !same(p.pendingQueue, exp.pendingQueue) || !same(p.conflicts, exp.conflicts))
    throw new Error('The backup could not be verified. Nothing was cleared.')
}

const targetChanged = () => new Error('The signed-in account changed during the switch. Nothing was cleared and the backup was kept. Check which account you are signed in to, then try again.')

/**
 * User-confirmed switch to a different account. Order: lock out writes, save any running focus timer, back up the outgoing
 * account to the separate backup database and verify it, then clear and change owner in one transaction. Any failure
 * releases the lock and leaves the data with its owner. Returns the export so the UI can offer a file download too, or
 * null if this account already owns the data (e.g. confirmed in another tab).
 */
export async function switchAccount(userId: string, email?: string, stillSignedIn?: () => Promise<boolean>): Promise<LocalExport | null> {
  const token = crypto.randomUUID()
  const from = await db.transaction('rw', db.meta, async () => {
    const o = await readOwner()
    if (o.userId === userId) return null
    if (await activeSwitch()) throw new Error('Another tab or window is already switching accounts.')
    await setMeta(SWITCH_LOCK, { token, at: Date.now() })
    return o
  })
  if (!from) return null
  const mine = async () => (await activeSwitch())?.token === token
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      // The timer is finalized inside the backup only. The live timer stays as it is until the clearing transaction below
      // succeeds, so any failure before that leaves it running, paused or not, exactly as the user left it.
      const { exp, timer, lastSeq, extra } = await buildExport(Date.now())
      const id = await saveSnapshot({ createdAt: Date.now(), reason: 'account-switch', userId: exp.userId, email: exp.email, unsynced: await countUnsynced() + extra, payload: exp })
      await verifySnapshot(id as number, exp)
      if (stillSignedIn && !await stillSignedIn()) throw targetChanged()
      const cleared = await db.transaction('rw', [...SYNCED_TABLES.map(table), db.syncQueue, db.conflicts, db.meta], async () => {
        const now = await readOwner()
        // Read synchronously inside the clearing transaction: the last moment at which the target can still be withdrawn.
        if (pageSession() !== undefined && pageSession() !== userId) throw targetChanged()
        if (!await mine() || now.userId !== from.userId || now.epoch !== from.epoch) throw new Error('The account switch was interrupted. Nothing was cleared.')
        // Second line of defence behind the lock: an edit newer than the backup means back up again, never clear it.
        if (await db.syncQueue.where('seq').above(lastSeq).count()) return false
        // Same for the timer: if it moved since the backup, the backup no longer says what is being cleared.
        if (canonicalJson(await getActiveFocus()) !== canonicalJson(timer)) return false
        for (const t of SYNCED_TABLES) await table(t).clear()
        await db.syncQueue.clear(); await db.conflicts.clear()
        for (const k of ['cursor', 'lastSyncedAt', 'activeFocus', SWITCH_LOCK]) await db.meta.delete(k)
        await setUser(userId, email); await setMeta('ownerEpoch', from.epoch + 1)
        return true
      })
      if (cleared) { running = null; return exp } // later syncs must not wait for, or share the result of, a run of the old account
    }
    throw new Error('Data kept changing during the backup. Nothing was cleared.')
  } finally {
    await db.transaction('rw', db.meta, async () => { if (await mine()) await db.meta.delete(SWITCH_LOCK) })
  }
}

interface Run { userId: string; again: boolean; result?: Promise<SyncResult> }
let running: Run | null = null

/** Push the queue then pull remote changes for `userId`. Overlapping calls for the same account coalesce into one extra pass. */
export function syncNow(remote: Remote, userId: string): Promise<SyncResult> {
  if (running?.result && running.userId === userId) { running.again = true; return running.result }
  const run: Run = { userId, again: false }
  running = run
  return run.result = (async () => {
    let total: SyncResult = { phase: 'idle', pushed: 0, pulled: 0, conflicts: 0, changedTables: [] }
    try {
      do {
        run.again = false
        const r = await pass(remote, userId)
        total = { ...total, phase: r.phase, pushed: total.pushed + r.pushed, pulled: total.pulled + r.pulled,
          conflicts: total.conflicts + r.conflicts, changedTables: [...new Set([...total.changedTables, ...r.changedTables])] }
        if (r.phase !== 'idle') { total = { ...total, error: r.error, errorKind: r.errorKind }; break } // keep why it stopped
      } while (run.again)
      return total
    } finally { if (running === run) running = null }
  })()
}

async function pass(remote: Remote, userId: string): Promise<SyncResult> {
  const out: SyncResult = { phase: 'idle', pushed: 0, pulled: 0, conflicts: 0, changedTables: [] }
  try {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return { ...out, phase: 'offline', errorKind: 'network', error: 'No internet connection' }
    const dev = await deviceId(), owner = await readOwner()
    if (owner.userId !== userId) throw new AccountChangedError()
    let pushFailure: { e: unknown } | undefined
    try { await push(remote, dev, owner, out) } catch (e) {
      // A record that cannot be pushed must not stop downloads. Without a connection, session or owner there is nothing to try.
      if (e instanceof AccountChangedError || ['network', 'auth'].includes(classifyError(e))) throw e
      pushFailure = { e }
    }
    await pull(remote, owner, out)
    if (pushFailure) throw pushFailure.e
    await ownedWrite(owner, [], () => setMeta('lastSyncedAt', Date.now()))
    return out
  } catch (e) {
    const errorKind = classifyError(e)
    return { ...out, phase: phaseFor(errorKind), errorKind, error: e instanceof Error ? e.message : String(e) }
  }
}

/** Held records are tried again on their own after this long (or at once when the user asks). */
export const HELD_RETRY_MS = 60 * 60_000
const isDue = (o: SyncOp) => !o.failedAt || Date.now() - o.failedAt >= HELD_RETRY_MS
export const heldOps = () => db.syncQueue.filter((o) => !!o.failedAt).toArray()
export const retryHeld = async () => {
  await userWrite([db.syncQueue], () => db.syncQueue.toCollection().modify((o) => { delete o.failedAt; delete o.error }))
  emitLocalChange()
}

async function push(remote: Remote, dev: string, owner: Owner, out: SyncResult) {
  // Queue is processed in order. A record that fails on its own is held back; any other failure stops the push and leaves the rest queued.
  for (;;) {
    const op = await db.syncQueue.orderBy('seq').filter(isDue).first()
    const rec = op && (SYNCED_TABLES as readonly string[]).includes(op.table) ? await table(op.table).get(op.recordId) : undefined
    await assertOwner(owner) // after the reads: still the owner now means both reads were this account's data
    if (!op) return
    if (!rec) { await ownedWrite(owner, [db.syncQueue], () => db.syncQueue.delete(op.seq!)); continue }
    let res: Awaited<ReturnType<Remote['push']>>
    try {
      res = await remote.push({
        table: op.table, id: rec.id, data: toData(rec), updatedAt: rec.updatedAt, deletedAt: rec.deletedAt, baseRev: rec.rev,
      }, dev)
    } catch (e) {
      // Anything not clearly caused by this record (including HTTP 500) may affect every record: keep the queue as it is.
      if (!isRecordError(e)) throw e
      await ownedWrite(owner, [db.syncQueue], () => db.syncQueue.update(op.seq!, { failedAt: Date.now(), error: (e as Error).message }))
      continue
    }
    await ownedWrite(owner, [table(op.table), db.syncQueue, db.conflicts], async () => {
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

async function pull(remote: Remote, owner: Owner, out: SyncResult) {
  let cursor = (await getMeta<number>('cursor')) ?? 0
  await assertOwner(owner)
  for (;;) {
    const rows = await remote.pull(cursor, 500)
    if (!rows.length) return
    for (const row of rows) {
      if (!(SYNCED_TABLES as readonly string[]).includes(row.table_name)) continue
      await ownedWrite(owner, [table(row.table_name), db.syncQueue, db.conflicts], async () => {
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
    await ownedWrite(owner, [], () => setMeta('cursor', cursor))
    if (rows.length < 500) return
  }
}

/** Restore a conflict's losing version as a fresh local edit (it then syncs normally). */
export async function restoreConflict(id: number): Promise<void> {
  const c = await db.conflicts.get(id)
  if (!c) return
  const now = Date.now()
  await userWrite([table(c.table), db.syncQueue, db.conflicts], async () => {
    if (!(await db.conflicts.get(id))) return // cleared by an account switch (or already restored) since it was read
    const prev = await table(c.table).get(c.recordId)
    await table(c.table).put({ ...c.data, id: c.recordId, createdAt: prev?.createdAt ?? now, updatedAt: now, deletedAt: c.deletedAt,
      version: (prev?.version ?? 0) + 1, dirty: 1, rev: prev?.rev } as unknown as Rec)
    await db.syncQueue.where('[table+recordId]').equals([c.table, c.recordId]).delete()
    await db.syncQueue.add({ table: c.table, recordId: c.recordId, op: 'put', createdAt: now })
    await db.conflicts.delete(id)
  })
}
export const dismissConflict = (id: number) => userWrite([db.conflicts], () => db.conflicts.delete(id))
