import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { backups } from '../db/backup'
import { parseBackup, type BackupRecord } from '../db/backupSchema'
import { db } from '../db/schema'
import { saveSetting } from '../db/settingsRepo'
import { createRecord, deleteRecord, updateRecord } from '../db/records'
import { bindUser, exportLocal, SYNCED_TABLES } from './engine'
import { applyRestore, previewRestore, RestoreError } from './restore'

const ctx = { knownTables: SYNCED_TABLES, dbVersion: db.verno }
const parse = (o: unknown) => parseBackup(JSON.stringify(o), ctx)
const task = (title: string) => ({ title, priority: 'low' as const, status: 'pending' as const, context: 'general' as const })
const snapshotOf = async () => Object.fromEntries(await Promise.all([...SYNCED_TABLES, 'syncQueue', 'conflicts'].map(async (t) => [t, await db.table(t).toArray()])))
const backupWith = (tables: Record<string, unknown[]>, over: Record<string, unknown> = {}) => ({ app: 'chimper', format: 1, exportedAt: 1, tables, ...over })
const rec = (id: string, over: Record<string, unknown> = {}): BackupRecord => ({ id, createdAt: 1, updatedAt: 1000, version: 1, title: id, priority: 'low', status: 'pending', context: 'general', ...over })

beforeEach(async () => { await db.delete(); await db.open(); await backups.snapshots.clear() })

describe('restore: round trip', () => {
  it('export -> wipe -> restore reproduces every record, queued for sync', async () => {
    const a = await createRecord<never>('tasks', task('A') as never), b = await createRecord<never>('tasks', task('B') as never)
    await saveSetting('app', { accent: 'rose' }); await deleteRecord('tasks', (b as { id: string }).id)
    const exp = JSON.parse(JSON.stringify(await exportLocal()))
    expect(exp.checksum).toMatch(/^sha256:/); expect(exp.dbVersion).toBe(db.verno); expect(exp.counts.tasks).toBe(2)
    await db.delete(); await db.open()
    const parsed = await parse(exp)
    const r = await applyRestore(parsed)
    expect(r).toMatchObject({ added: 3, updated: 0, skipped: 0 })
    const rows = await db.tasks.toArray()
    expect(rows.map((t) => t.id).sort()).toEqual([(a as { id: string }).id, (b as { id: string }).id].sort())
    expect(rows.find((t) => t.id === (b as { id: string }).id)!.deletedAt).toBeDefined()
    expect(rows.every((t) => t.dirty === 1)).toBe(true)
    expect(await db.syncQueue.count()).toBe(3)
    expect((await db.settings.get('app'))!.value).toEqual({ accent: 'rose' })
  })
  it('is idempotent: restoring the same file twice changes nothing the second time', async () => {
    await createRecord<never>('tasks', task('A') as never)
    const exp = JSON.parse(JSON.stringify(await exportLocal())); await db.delete(); await db.open()
    await applyRestore(await parse(exp))
    const before = await snapshotOf(); const snapsBefore = await backups.snapshots.count()
    const r = await applyRestore(await parse(exp))
    expect(r).toMatchObject({ added: 0, updated: 0 }); expect(await snapshotOf()).toEqual(before)
    expect(await backups.snapshots.count()).toBe(snapsBefore) // nothing changed -> no snapshot either
  })
})

describe('restore: merge-only', () => {
  it('never deletes local-only records', async () => {
    const mine = await createRecord<never>('tasks', task('local only') as never)
    await applyRestore(await parse(backupWith({ tasks: [rec('from-backup')] })))
    expect(await db.tasks.get((mine as { id: string }).id)).toBeDefined(); expect(await db.tasks.count()).toBe(2)
  })
  it('keeps a newer local record, applies a newer backup record and saves the displaced local version', async () => {
    const keep = await createRecord<never>('tasks', task('keep') as never, 'keep' as never) as { id: string; updatedAt: number }
    const old = await createRecord<never>('tasks', task('old local') as never, 'old' as never) as { id: string }
    await db.tasks.update('old', { updatedAt: 500 })
    const parsed = await parse(backupWith({ tasks: [rec('keep', { updatedAt: keep.updatedAt - 100, title: 'stale backup' }), rec('old', { updatedAt: 9_000, title: 'newer backup' })] }))
    const prev = await previewRestore(parsed); expect(prev).toMatchObject({ add: 0, update: 1, skip: 1 })
    const r = await applyRestore(parsed)
    expect(r).toMatchObject({ added: 0, updated: 1, skipped: 1 })
    expect((await db.tasks.get('keep'))!.title).toBe('keep')
    const upd = (await db.tasks.get(old.id))!; expect(upd.title).toBe('newer backup'); expect(upd.dirty).toBe(1); expect(upd.version).toBeGreaterThan(1)
    const c = await db.conflicts.toArray(); expect(c).toHaveLength(1); expect(c[0].data.title).toBe('old local')
  })
  it('equal timestamps keep the local record', async () => {
    await createRecord<never>('tasks', task('local') as never, 'e' as never); const t = (await db.tasks.get('e'))!.updatedAt
    expect((await applyRestore(await parse(backupWith({ tasks: [rec('e', { updatedAt: t, title: 'backup' })] })))).updated).toBe(0)
    expect((await db.tasks.get('e'))!.title).toBe('local')
  })
  it('tombstones: an older backup tombstone cannot delete a newer live edit; a newer one deletes (soft)', async () => {
    await createRecord<never>('tasks', task('live') as never, 'l' as never); await createRecord<never>('tasks', task('live2') as never, 'm' as never)
    await db.tasks.update('m', { updatedAt: 100 })
    await applyRestore(await parse(backupWith({ tasks: [rec('l', { updatedAt: 1, deletedAt: 1 }), rec('m', { updatedAt: 5_000, deletedAt: 5_000 })] })))
    expect((await db.tasks.get('l'))!.deletedAt).toBeUndefined()
    expect((await db.tasks.get('m'))!.deletedAt).toBe(5_000); expect(await db.tasks.count()).toBe(2)
  })
  it('strips incoming dirty/rev, keeps the local rev, and coalesces the queue to one op per record', async () => {
    await createRecord<never>('tasks', task('x') as never, 'x' as never); await db.tasks.update('x', { rev: 7, updatedAt: 1 })
    await applyRestore(await parse(backupWith({ tasks: [rec('x', { updatedAt: 99, rev: 3, dirty: 0 })] })))
    const x = (await db.tasks.get('x'))!; expect(x.rev).toBe(7); expect(x.dirty).toBe(1)
    expect(await db.syncQueue.where('[table+recordId]').equals(['tasks', 'x']).count()).toBe(1)
  })
  it('preserves the sync queue: unrelated and skipped records keep their pending op; an applied record gets exactly one op', async () => {
    const mk = async (id: string) => { await createRecord<never>('tasks', task(id) as never, id as never) }
    await mk('unrelated'); await mk('skipped'); await mk('applied')
    await db.tasks.update('applied', { updatedAt: 1 }) // older than the backup copy below, so it will be applied
    await saveSetting('app', { x: 1 })               // pending op on a different table, absent from the backup
    // a second, stale op for "applied" so coalescing has something to collapse
    await db.syncQueue.add({ table: 'tasks', recordId: 'applied', op: 'put', createdAt: 1 })
    const opsBefore = await db.syncQueue.toArray()
    const keyOf = (o: { table: string; recordId: string }) => `${o.table}/${o.recordId}`
    const untouchedKeys = ['tasks/unrelated', 'tasks/skipped', 'settings/app']
    const before = (k: string) => opsBefore.filter((o) => keyOf(o) === k)
    expect(before('tasks/applied')).toHaveLength(2)
    for (const k of untouchedKeys) expect(before(k)).toHaveLength(1)

    const skippedLocalAt = (await db.tasks.get('skipped'))!.updatedAt
    const r = await applyRestore(await parse(backupWith({ tasks: [
      rec('skipped', { updatedAt: skippedLocalAt - 1, title: 'older backup' }),   // local is newer: skipped
      rec('applied', { updatedAt: 9_000, title: 'newer backup' }),                // backup is newer: applied
      rec('brand-new'),                                                           // not local: added
    ] })))
    expect(r).toMatchObject({ added: 1, updated: 1, skipped: 1 })

    const after = await db.syncQueue.toArray()
    // 1 + 2: untouched entries are exactly the same rows (same seq, createdAt, op), not re-created
    for (const k of untouchedKeys) expect(after.filter((o) => keyOf(o) === k)).toEqual(before(k))
    // 3: each applied record has exactly one op, and it is a fresh one
    for (const id of ['applied', 'brand-new']) expect(after.filter((o) => keyOf(o) === `tasks/${id}`)).toHaveLength(1)
    expect(after.find((o) => keyOf(o) === 'tasks/applied')!.seq).toBeGreaterThan(Math.max(...opsBefore.map((o) => o.seq!)))
    // 4: nothing else was added or removed: the queue is exactly {untouched} + one op per applied record
    expect(after.map(keyOf).sort()).toEqual(['settings/app', 'tasks/applied', 'tasks/brand-new', 'tasks/skipped', 'tasks/unrelated'])
    // the skipped record's local data was not touched either
    expect((await db.tasks.get('skipped'))!.title).toBe('skipped')
  })
  it('restores a legacy v5 savings goal as openingPaise', async () => {
    await applyRestore(await parse(backupWith({ finance_savings_goals: [{ id: 'g', createdAt: 1, updatedAt: 5, version: 1, name: 'Trip', targetPaise: 100, savedPaise: 4200 }] })))
    const g = (await db.finance_savings_goals.get('g'))! as unknown as Record<string, unknown>; expect(g.openingPaise).toBe(4200); expect('savedPaise' in g).toBe(false)
  })
})

describe('restore: safety', () => {
  it('saves a pre-restore snapshot of the previous data before applying', async () => {
    await createRecord<never>('tasks', task('before') as never)
    const r = await applyRestore(await parse(backupWith({ tasks: [rec('new')] })))
    const snaps = await backups.snapshots.toArray(); expect(snaps).toHaveLength(1)
    expect(snaps[0]).toMatchObject({ reason: 'pre-restore', id: r.snapshotId })
    expect((snaps[0].payload.tables.tasks as { title: string }[]).map((t) => t.title)).toEqual(['before'])
  })
  it('is all-or-nothing: a failure mid-restore leaves every table, the queue and conflicts untouched', async () => {
    await createRecord<never>('tasks', task('mine') as never, 'm' as never); await db.tasks.update('m', { updatedAt: 1 })
    const before = await snapshotOf()
    const boom = () => { throw new Error('disk exploded') }
    db.projects.hook('creating', boom) // fires after the tasks table was already written inside the same transaction
    const parsed = await parse(backupWith({ tasks: [rec('m', { updatedAt: 9_000, title: 'theirs' }), rec('n')], projects: [rec('p')] }))
    await expect(applyRestore(parsed)).rejects.toThrow('disk exploded')
    db.projects.hook('creating').unsubscribe(boom)
    expect(await snapshotOf()).toEqual(before)
  })
  it('aborts untouched when the safety snapshot cannot be saved', async () => {
    await createRecord<never>('tasks', task('mine') as never)
    const before = await snapshotOf()
    const spy = vi.spyOn(backups.snapshots, 'add').mockRejectedValue(new Error('snapshot failed'))
    await expect(applyRestore(await parse(backupWith({ tasks: [rec('n')] })))).rejects.toThrow('snapshot failed')
    spy.mockRestore(); expect(await snapshotOf()).toEqual(before)
  })
  it('refuses a backup from another account unless explicitly allowed', async () => {
    await bindUser('u1', 'a@x.com')
    const parsed = await parse(backupWith({ tasks: [rec('n')] }, { userId: 'u2', email: 'b@x.com' }))
    expect(await previewRestore(parsed)).toMatchObject({ foreignAccount: true, backupEmail: 'b@x.com', boundEmail: 'a@x.com' })
    await expect(applyRestore(parsed)).rejects.toBeInstanceOf(RestoreError); expect(await db.tasks.count()).toBe(0)
    expect((await applyRestore(parsed, { allowForeignAccount: true })).added).toBe(1)
  })
  it('allows a same-account backup, and any backup on a device not bound to an account', async () => {
    expect((await applyRestore(await parse(backupWith({ tasks: [rec('a')] }, { userId: 'u9' })))).added).toBe(1)
    await bindUser('u1')
    expect((await applyRestore(await parse(backupWith({ tasks: [rec('b')] }, { userId: 'u1' })))).added).toBe(1)
  })
  it('writes nothing for an empty or all-skipped backup', async () => {
    const before = await snapshotOf()
    expect(await applyRestore(await parse(backupWith({})))).toMatchObject({ added: 0, updated: 0 })
    expect(await snapshotOf()).toEqual(before); expect(await backups.snapshots.count()).toBe(0)
  })
  it('updateRecord after restore keeps working on restored rows (sync fields are consistent)', async () => {
    await applyRestore(await parse(backupWith({ tasks: [rec('r')] })))
    const u = await updateRecord<never>('tasks', 'r', { title: 'edited' } as never) as { version: number } | undefined
    expect(u!.version).toBeGreaterThan(1)
  })
})
