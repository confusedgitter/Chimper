import { db, type SettingsRecord } from './schema'
import { emitLocalChange } from './events'
import { reportWriteFailure } from './health'
import { userWrite } from './owner'

export async function loadSetting<T>(id: string): Promise<T | undefined> {
  const rec = await db.settings.get(id)
  return rec && !rec.deletedAt ? (rec.value as T) : undefined
}

/** Writes a settings record and queues one coalesced sync op for it. */
export async function saveSetting(id: string, value: unknown): Promise<void> {
  const now = Date.now()
  try { await userWrite([db.settings, db.syncQueue], async () => {
    const prev = await db.settings.get(id)
    const rec: SettingsRecord = {
      id, value, createdAt: prev?.createdAt ?? now, updatedAt: now, version: (prev?.version ?? 0) + 1, dirty: 1, rev: prev?.rev,
    }
    await db.settings.put(rec)
    await db.syncQueue.where('[table+recordId]').equals(['settings', id]).delete()
    await db.syncQueue.add({ table: 'settings', recordId: id, op: 'put', createdAt: now })
  }) } catch (e) { reportWriteFailure(e); throw e }
  emitLocalChange()
}

export async function requestPersistentStorage(): Promise<boolean | undefined> {
  try { return await navigator.storage?.persist?.() } catch { /* best effort (iOS may evict otherwise) */ return undefined }
}
