import { describe, expect, it } from 'vitest'
import { BackupError, canonicalJson, checksumOf, countsOf, MAX_BACKUP_BYTES, parseBackup } from './backupSchema'

const ctx = { knownTables: ['tasks', 'settings', 'finance_savings_goals'], dbVersion: 6 }
const rec = (id: string, over: Record<string, unknown> = {}) => ({ id, createdAt: 1, updatedAt: 10, version: 1, title: id, ...over })
const file = (over: Record<string, unknown> = {}) => ({ app: 'chimper', format: 1, exportedAt: 5, tables: { tasks: [rec('a')] }, pendingQueue: [], conflicts: [], ...over })
const text = (o: unknown) => JSON.stringify(o)
const code = async (t: string) => { try { await parseBackup(t, ctx); return 'ok' } catch (e) { return e instanceof BackupError ? e.code : `other:${(e as Error).message}` } }

describe('parseBackup: whole-file errors', () => {
  it('rejects non-JSON, empty and truncated files', async () => {
    expect(await code('')).toBe('invalid-json')
    expect(await code('not json')).toBe('invalid-json')
    expect(await code(text(file()).slice(0, 40))).toBe('invalid-json')
  })
  it('rejects files that are not Chimper backups', async () => {
    expect(await code(text({ hello: 1 }))).toBe('not-a-backup')
    expect(await code(text([1, 2]))).toBe('not-a-backup')
    expect(await code(text(file({ app: 'other' })))).toBe('not-a-backup')
  })
  it('rejects unsupported format and newer database versions, accepts missing/older dbVersion', async () => {
    expect(await code(text(file({ format: 2 })))).toBe('unsupported-format')
    expect(await code(text(file({ format: undefined })))).toBe('unsupported-format')
    expect(await code(text(file({ dbVersion: 7 })))).toBe('newer-database')
    expect(await code(text(file({ dbVersion: 'x' })))).toBe('newer-database')
    expect(await code(text(file({ dbVersion: 5 })))).toBe('ok')
    expect(await code(text(file()))).toBe('ok')
  })
  it('rejects missing, non-object and non-array tables', async () => {
    expect(await code(text(file({ tables: undefined })))).toBe('bad-structure')
    expect(await code(text(file({ tables: [] })))).toBe('bad-structure')
    expect(await code(text(file({ tables: { tasks: { a: 1 } } })))).toBe('bad-structure')
  })
  it('rejects oversize input', async () => { expect(await code(' '.repeat(MAX_BACKUP_BYTES + 1))).toBe('too-large') })
})

describe('parseBackup: integrity', () => {
  it('accepts a correct checksum, regardless of key order, and records that it was verified', async () => {
    const tables = { tasks: [rec('a', { z: 1, b: 2 })] }
    const p = await parseBackup(text(file({ tables, checksum: await checksumOf(tables), counts: countsOf(tables) })), ctx)
    expect(p.checksumVerified).toBe(true)
    const reordered = '{"app":"chimper","format":1,"tables":{"tasks":[{"b":2,"z":1,"title":"a","version":1,"updatedAt":10,"createdAt":1,"id":"a"}]},"checksum":"' + (await checksumOf(tables)) + '"}'
    expect((await parseBackup(reordered, ctx)).checksumVerified).toBe(true)
  })
  it('detects edited data, malformed checksums and wrong counts', async () => {
    const tables = { tasks: [rec('a')] }, checksum = await checksumOf(tables)
    expect(await code(text(file({ tables: { tasks: [rec('a', { title: 'edited' })] }, checksum })))).toBe('checksum-mismatch')
    expect(await code(text(file({ tables, checksum: 'sha256:zz' })))).toBe('bad-checksum')
    expect(await code(text(file({ tables, checksum: 5 })))).toBe('bad-checksum')
    expect(await code(text(file({ tables, counts: { tasks: 2 } })))).toBe('counts-mismatch')
    expect(await code(text(file({ tables, counts: 'x' })))).toBe('bad-structure')
  })
  it('stays backward compatible: format 1 without checksum/counts/dbVersion is accepted, unverified', async () => {
    const p = await parseBackup(text(file()), ctx)
    expect(p.checksumVerified).toBe(false); expect(p.tables.tasks).toHaveLength(1)
  })
  it('canonicalJson ignores undefined and key order', () => { expect(canonicalJson({ b: 1, a: undefined, c: [undefined] })).toBe('{"b":1,"c":[null]}') })
})

describe('parseBackup: records', () => {
  it('skips and reports invalid records but keeps valid ones', async () => {
    const tables = { tasks: [rec('ok'), 5, null, [], rec('', {}), rec('x', { updatedAt: NaN }), rec('y', { createdAt: 'a' }), rec('v', { version: undefined }), rec('d', { deletedAt: 'now' }), { ...rec('big'), id: 'x'.repeat(200) }] }
    const p = await parseBackup(text(file({ tables })), ctx)
    expect(p.tables.tasks.map((r) => r.id)).toEqual(['ok'])
    expect(p.issues.length).toBeGreaterThanOrEqual(8)
  })
  it('rejects records with an own __proto__ key', async () => {
    const p = await parseBackup('{"app":"chimper","format":1,"tables":{"tasks":[{"id":"a","createdAt":1,"updatedAt":1,"version":1,"__proto__":{"polluted":true}}]}}', ctx)
    expect(p.tables.tasks).toHaveLength(0); expect(p.issues[0].reason).toMatch(/forbidden/)
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })
  it('collapses duplicate ids to the newest and reports it', async () => {
    const p = await parseBackup(text(file({ tables: { tasks: [rec('a', { updatedAt: 5, title: 'old' }), rec('a', { updatedAt: 9, title: 'new' }), rec('a', { updatedAt: 7, title: 'mid' })] } })), ctx)
    expect(p.tables.tasks).toHaveLength(1); expect(p.tables.tasks[0].title).toBe('new'); expect(p.issues).toHaveLength(2)
  })
  it('ignores unknown tables and treats null deletedAt as live', async () => {
    const p = await parseBackup(text(file({ tables: { tasks: [rec('a', { deletedAt: null })], mystery: [rec('m')] } })), ctx)
    expect(p.ignoredTables).toEqual(['mystery']); expect(p.tables.mystery).toBeUndefined(); expect('deletedAt' in p.tables.tasks[0]).toBe(false)
  })
  it('migrates a v5 savings goal: savedPaise becomes openingPaise', async () => {
    const p = await parseBackup(text(file({ tables: { finance_savings_goals: [rec('g', { savedPaise: 12345 }), rec('h', { savedPaise: -1 }), rec('i', { openingPaise: 7, savedPaise: 99 })] } })), ctx)
    const g = Object.fromEntries(p.tables.finance_savings_goals.map((r) => [r.id, r]))
    expect(g.g).toMatchObject({ openingPaise: 12345 }); expect('savedPaise' in g.g).toBe(false)
    expect(g.h.openingPaise).toBe(0); expect(g.i.openingPaise).toBe(7)
  })
})
