import { validate, type Entry } from '../modules/life/model'
import type { LocalExport } from './backup'

/** Pure backup parsing + validation (no database access, no UI). Integrity only: a SHA-256 checksum detects corruption/truncation, NOT tampering. */
export const BACKUP_FORMAT = 1
export const MAX_BACKUP_BYTES = 50 * 1024 * 1024

export type BackupErrorCode =
  | 'too-large' | 'invalid-json' | 'not-a-backup' | 'unsupported-format' | 'newer-database' | 'bad-structure' | 'bad-checksum' | 'checksum-mismatch' | 'counts-mismatch'
export class BackupError extends Error {
  code: BackupErrorCode
  constructor(code: BackupErrorCode, message: string) { super(message); this.name = 'BackupError'; this.code = code }
}

export interface RecordIssue { table: string; id?: string; reason: string }
export type BackupRecord = { id: string; createdAt: number; updatedAt: number; version: number; deletedAt?: number } & Record<string, unknown>
export interface ParsedBackup {
  exportedAt?: number; userId?: string; email?: string; dbVersion?: number
  /** Whether the file carried a checksum that was verified (older format-1 files have none). */
  checksumVerified: boolean
  tables: Record<string, BackupRecord[]>
  ignoredTables: string[]
  issues: RecordIssue[]
}
export interface ParseContext { knownTables: readonly string[]; dbVersion: number }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const hasOwn = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k)

/** Deterministic JSON (sorted keys) so the checksum does not depend on key order. */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map((x) => canonicalJson(x === undefined ? null : x)).join(',')}]`
  if (isObj(v)) return `{${Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonicalJson(v[k])}`).join(',')}}`
  return JSON.stringify(v) ?? 'null'
}
export async function sha256Hex(text: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('')
}
export const checksumOf = async (tables: Record<string, unknown[]>) => `sha256:${await sha256Hex(canonicalJson(tables))}`
export const countsOf = (tables: Record<string, unknown[]>) => Object.fromEntries(Object.entries(tables).map(([k, v]) => [k, v.length]))

/** Brings older record shapes forward. Currently: v5 savings goals stored a mutable `savedPaise` (now `openingPaise`). */
function migrate(table: string, r: Record<string, unknown>): Record<string, unknown> {
  if (table === 'finance_savings_goals' && r.openingPaise === undefined) {
    const { savedPaise, ...rest } = r
    return { ...rest, openingPaise: typeof savedPaise === 'number' && Number.isSafeInteger(savedPaise) && savedPaise >= 0 ? savedPaise : 0 }
  }
  return r
}

function checkRecord(table: string, raw: unknown): { rec?: BackupRecord; reason?: string } {
  if (!isObj(raw)) return { reason: 'not an object' }
  if (hasOwn(raw, '__proto__')) return { reason: 'forbidden key' }
  const id = raw.id
  if (typeof id !== 'string' || id.length === 0 || id.length > 128) return { reason: 'missing or invalid id' }
  if (!finite(raw.createdAt) || !finite(raw.updatedAt) || raw.createdAt < 0 || raw.updatedAt < 0) return { reason: 'missing or invalid timestamps' }
  if (!finite(raw.version)) return { reason: 'missing or invalid version' }
  if (raw.deletedAt !== undefined && raw.deletedAt !== null && !finite(raw.deletedAt)) return { reason: 'invalid deletedAt' }
  if (table === 'life_entries' && !raw.deletedAt && validate(raw as unknown as Entry)) return { reason: 'invalid life entry' }
  const rec = migrate(table, { ...raw })
  if (rec.deletedAt === null) delete rec.deletedAt
  return { rec: rec as BackupRecord }
}

export async function parseBackup(text: string, ctx: ParseContext): Promise<ParsedBackup> {
  if (text.length > MAX_BACKUP_BYTES) throw new BackupError('too-large', 'This file is larger than 50 MB, which is more than a Chimper backup should be.')
  let json: unknown
  try { json = JSON.parse(text) } catch { throw new BackupError('invalid-json', 'This file is not valid JSON. It may be truncated or damaged.') }
  if (!isObj(json) || json.app !== 'chimper') throw new BackupError('not-a-backup', 'This is not a Chimper backup file.')
  if (json.format !== BACKUP_FORMAT) throw new BackupError('unsupported-format', `Unsupported backup format (${String(json.format)}). Update Chimper and try again.`)
  if (json.dbVersion !== undefined && (!finite(json.dbVersion) || json.dbVersion > ctx.dbVersion))
    throw new BackupError('newer-database', 'This backup was made by a newer version of Chimper. Update Chimper first, then import it.')
  if (!isObj(json.tables)) throw new BackupError('bad-structure', 'The backup has no data tables.')

  const rawTables = json.tables
  for (const [name, rows] of Object.entries(rawTables)) if (!Array.isArray(rows)) throw new BackupError('bad-structure', `Table "${name}" is not a list of records.`)

  // Integrity checks run on the file as written, before any filtering.
  let checksumVerified = false
  if (json.checksum !== undefined) {
    if (typeof json.checksum !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(json.checksum)) throw new BackupError('bad-checksum', 'The backup checksum is malformed.')
    if (json.checksum !== (await checksumOf(rawTables as Record<string, unknown[]>))) throw new BackupError('checksum-mismatch', 'The backup failed its integrity check (checksum mismatch). The file is damaged or was edited.')
    checksumVerified = true
  }
  if (json.counts !== undefined) {
    if (!isObj(json.counts)) throw new BackupError('bad-structure', 'The backup record counts are malformed.')
    for (const [name, n] of Object.entries(json.counts))
      if (n !== (rawTables[name] as unknown[] | undefined)?.length) throw new BackupError('counts-mismatch', `Table "${name}" does not contain the number of records the backup says it should.`)
  }

  const known = new Set(ctx.knownTables)
  const tables: Record<string, BackupRecord[]> = {}, ignoredTables: string[] = [], issues: RecordIssue[] = []
  for (const [name, rows] of Object.entries(rawTables) as [string, unknown[]][]) {
    if (!known.has(name)) { ignoredTables.push(name); continue }
    const byId = new Map<string, BackupRecord>()
    for (const raw of rows) {
      const { rec, reason } = checkRecord(name, raw)
      if (!rec) { issues.push({ table: name, id: isObj(raw) && typeof raw.id === 'string' ? raw.id : undefined, reason: reason! }); continue }
      const prev = byId.get(rec.id)
      if (prev) issues.push({ table: name, id: rec.id, reason: 'duplicate id in file; newest kept' })
      if (!prev || rec.updatedAt >= prev.updatedAt) byId.set(rec.id, rec)
    }
    tables[name] = [...byId.values()]
  }
  return {
    exportedAt: finite(json.exportedAt) ? json.exportedAt : undefined,
    userId: typeof json.userId === 'string' ? json.userId : undefined,
    email: typeof json.email === 'string' ? json.email : undefined,
    dbVersion: finite(json.dbVersion) ? json.dbVersion : undefined,
    checksumVerified, tables, ignoredTables, issues,
  }
}

export type { LocalExport }
