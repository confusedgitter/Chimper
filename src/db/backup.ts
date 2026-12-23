import Dexie, { type EntityTable } from 'dexie'

/** Separate IndexedDB so backups survive any wipe/reset of the main `chimper` database. */
export interface Snapshot { id?: number; createdAt: number; reason: string; userId?: string; email?: string; unsynced: number; payload: LocalExport }
export interface LocalExport {
  app: 'chimper'; format: 1; exportedAt: number; userId?: string; email?: string
  tables: Record<string, unknown[]>; pendingQueue: unknown[]; conflicts: unknown[]
  /** Optional additive fields (absent in older format-1 files). `checksum` is integrity-only, not authenticity. */
  dbVersion?: number; counts?: Record<string, number>; checksum?: string
}
class BackupDB extends Dexie {
  snapshots!: EntityTable<Snapshot, 'id'>
  constructor() { super('chimper-backups'); this.version(1).stores({ snapshots: '++id, createdAt, userId' }) }
}
export const backups = new BackupDB()

export const saveSnapshot = (s: Omit<Snapshot, 'id'>) => backups.snapshots.add(s)
export const listSnapshots = () => backups.snapshots.orderBy('createdAt').reverse().toArray()
export const deleteSnapshot = (id: number) => backups.snapshots.delete(id)
