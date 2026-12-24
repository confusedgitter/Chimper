import { db, type SyncFields } from './schema'
import { emitLocalChange } from './events'
import { reportWriteFailure } from './health'
import { userWrite } from './owner'
import type { SYNCED_TABLES } from '../sync/engine'

type Name = Exclude<(typeof SYNCED_TABLES)[number], 'settings'>
export type Body<T extends SyncFields> = Omit<T, keyof SyncFields>
const tbl = (n: Name) => db.table<Record<string, unknown>, string>(n)

/**
 * The single local-first write path for module records: stamps sync fields, marks dirty, and keeps exactly
 * one coalesced queue op per record. `fn` receives the previous record (if any) and returns the new body.
 */
async function write<T extends SyncFields>(name: Name, id: string, fn: (prev: T | undefined) => Record<string, unknown> | undefined, deletedAt?: number): Promise<T | undefined> {
  const now = Date.now()
  let out: T | undefined
  try { await userWrite([tbl(name), db.syncQueue], async () => {
    const prev = (await tbl(name).get(id)) as unknown as T | undefined
    const body = fn(prev)
    if (!body) return
    const rec = { ...body, id, createdAt: prev?.createdAt ?? now, updatedAt: now, version: (prev?.version ?? 0) + 1, dirty: 1, rev: prev?.rev, deletedAt } as unknown as T
    await tbl(name).put(rec as unknown as Record<string, unknown>)
    await db.syncQueue.where('[table+recordId]').equals([name, id]).delete()
    await db.syncQueue.add({ table: name, recordId: id, op: 'put', createdAt: now })
    out = rec
  }) } catch (e) { reportWriteFailure(e); throw e }
  emitLocalChange()
  return out
}

export const createRecord = <T extends SyncFields>(name: Name, body: Body<T>, id: string = crypto.randomUUID()) =>
  write<T>(name, id, () => ({ ...body })) as Promise<T>

/** Upsert with a caller-chosen id (also revives a soft-deleted record). */
export const putRecord = <T extends SyncFields>(name: Name, id: string, body: Body<T>) => write<T>(name, id, () => ({ ...body }))

export const updateRecord = <T extends SyncFields>(name: Name, id: string, patch: Partial<Body<T>>) =>
  write<T>(name, id, (prev) => (prev && !prev.deletedAt ? { ...prev, ...patch } : undefined))

/** Soft delete (tombstone) so the deletion syncs. */
export const deleteRecord = (name: Name, id: string) =>
  write<SyncFields>(name, id, (prev) => (prev ? { ...prev } : undefined), Date.now())
