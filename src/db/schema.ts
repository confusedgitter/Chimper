import Dexie, { type EntityTable } from 'dexie'

/** Fields every synced record carries. Added now so sync (batch 2) needs no data migration. */
export interface SyncFields {
  id: string // client-generated UUID, or a fixed key for singleton records
  userId?: string
  createdAt: number
  updatedAt: number
  deletedAt?: number // soft delete
  version: number
  dirty: 0 | 1 // 1 = has local changes not yet pushed
}

export interface SettingsRecord extends SyncFields { value: unknown }
export interface SyncOp { seq?: number; table: string; recordId: string; op: 'put' | 'delete'; createdAt: number }
export interface MetaRecord { key: string; value: unknown }

class ChimperDB extends Dexie {
  settings!: EntityTable<SettingsRecord, 'id'>
  syncQueue!: EntityTable<SyncOp, 'seq'>
  meta!: EntityTable<MetaRecord, 'key'>

  constructor() {
    super('chimper')
    // Add future module tables in new version() blocks; never edit a shipped version.
    this.version(1).stores({
      settings: 'id, updatedAt, dirty',
      syncQueue: '++seq, [table+recordId], createdAt',
      meta: 'key',
    })
  }
}

export const db = new ChimperDB()
