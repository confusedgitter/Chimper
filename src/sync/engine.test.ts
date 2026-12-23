import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '../db/schema'
import { saveSetting } from '../db/settingsRepo'
import { backups } from '../db/backup'
import { bindUser, restoreConflict, switchAccount, syncNow } from './engine'
import { AuthError, NetworkError, RemoteError, type PushInput, type PushResult, type Remote, type RemoteRow } from './remote'

/** In-memory server mirroring push_record() semantics from the SQL migration. */
class FakeServer implements Remote {
  rows = new Map<string, RemoteRow>(); seq = 0; down = false; losers: unknown[] = []
  pushes = 0; failPullAfterPages = -1; pagesServed = 0
  private bump(i: PushInput, prev?: RemoteRow): RemoteRow {
    const row: RemoteRow = { table_name: i.table, id: i.id, data: i.data, client_updated_at: i.updatedAt, deleted_at: i.deletedAt ?? null, rev: (prev?.rev ?? 0) + 1, change_seq: ++this.seq }
    this.rows.set(`${i.table}/${i.id}`, row); return row
  }
  async push(i: PushInput, _dev?: string): Promise<PushResult> {
    if (this.down) throw new NetworkError('network')
    this.pushes++
    const cur = this.rows.get(`${i.table}/${i.id}`)
    if (cur && cur.client_updated_at === i.updatedAt && (cur.deleted_at ?? undefined) === i.deletedAt && JSON.stringify(cur.data) === JSON.stringify(i.data)) return { status: 'ok', row: cur } // idempotent retry
    if (!cur || cur.rev === i.baseRev) return { status: 'ok', row: this.bump(i, cur) }
    if (i.updatedAt > cur.client_updated_at) { this.losers.push(cur); return { status: 'won', row: this.bump(i, cur) } }
    this.losers.push(i); return { status: 'lost', row: cur }
  }
  async pull(after: number, limit: number) {
    if (this.down) throw new NetworkError('network')
    if (this.failPullAfterPages >= 0 && this.pagesServed++ >= this.failPullAfterPages) throw new NetworkError('network')
    return [...this.rows.values()].filter((r) => r.change_seq > after).sort((a, b) => a.change_seq - b.change_seq).slice(0, limit)
  }
  external(id: string, value: unknown, at: number) { // another device's write
    const cur = this.rows.get(`settings/${id}`)
    this.bump({ table: 'settings', id, data: { value, createdAt: 1, version: 1 }, updatedAt: at }, cur)
  }
}

let srv: FakeServer
beforeEach(async () => { await db.delete(); await db.open(); srv = new FakeServer() })

describe('sync engine', () => {
  it('uploads existing local data on first sign-in and clears the queue', async () => {
    await saveSetting('app', { a: 1 })
    await bindUser('u1')
    const r = await syncNow(srv)
    expect(r.phase).toBe('idle'); expect(srv.rows.get('settings/app')!.data.value).toEqual({ a: 1 })
    expect(await db.syncQueue.count()).toBe(0); expect((await db.settings.get('app'))!.dirty).toBe(0)
  })
  it('queues offline writes and flushes when back online, coalescing edits', async () => {
    await bindUser('u1'); srv.down = true
    await saveSetting('app', 1); await saveSetting('app', 2)
    expect((await syncNow(srv)).phase).toBe('offline'); expect(await db.syncQueue.count()).toBe(1)
    srv.down = false; await syncNow(srv)
    expect(srv.rows.get('settings/app')!.data.value).toBe(2); expect(await db.syncQueue.count()).toBe(0)
  })
  it('pulls remote changes', async () => {
    await bindUser('u1'); srv.external('layout:mobile', [1], 10)
    const r = await syncNow(srv); expect(r.changedTables).toContain('settings')
    expect((await db.settings.get('layout:mobile'))!.value).toEqual([1])
  })
  it('conflict: newer local edit wins and server loser is kept', async () => {
    await bindUser('u1'); await saveSetting('app', 'base'); await syncNow(srv)
    srv.external('app', 'remote', 5)           // other device edit (older timestamp)
    await saveSetting('app', 'local')          // our unpushed, newer edit
    await syncNow(srv)
    expect(srv.rows.get('settings/app')!.data.value).toBe('local'); expect(srv.losers).toHaveLength(1)
    expect((await db.settings.get('app'))!.value).toBe('local')
  })
  it('conflict: newer remote wins; local edit saved for restore, and restore re-syncs', async () => {
    await bindUser('u1'); await saveSetting('app', 'base'); await syncNow(srv)
    await saveSetting('app', 'local')
    srv.external('app', 'remote', Date.now() + 10_000)
    const r = await syncNow(srv)
    expect(r.conflicts).toBeGreaterThan(0); expect((await db.settings.get('app'))!.value).toBe('remote')
    const [c] = await db.conflicts.toArray(); expect(c.data.value).toBe('local')
    await restoreConflict(c.id!); await syncNow(srv)
    expect(srv.rows.get('settings/app')!.data.value).toBe('local'); expect(await db.conflicts.count()).toBe(0)
  })
  it('different account never clears data on its own; switching backs up first', async () => {
    await bindUser('u1', 'a@x.com'); await saveSetting('app', 1); await saveSetting('layout:mobile', [2])
    const r = await bindUser('u2', 'b@x.com')
    expect(r).toMatchObject({ prevUserId: 'u1', prevEmail: 'a@x.com', unsynced: 2 })
    expect(await db.settings.count()).toBe(2); expect(await db.syncQueue.count()).toBe(2) // untouched
    await switchAccount('u2', 'b@x.com')
    expect(await db.settings.count()).toBe(0); expect(await db.syncQueue.count()).toBe(0)
    const snaps = await backups.snapshots.toArray()
    expect(snaps).toHaveLength(1); expect(snaps[0]).toMatchObject({ email: 'a@x.com', unsynced: 2 })
    expect(snaps[0].payload.tables.settings).toHaveLength(2); expect(await bindUser('u2')).toBe('ok')
  })
  it('never wipes unsynced data when re-binding the same user', async () => {
    await bindUser('u1'); srv.down = true; await saveSetting('app', 9); expect(await bindUser('u1')).toBe('ok')
    expect(await db.settings.count()).toBe(1); expect(await db.syncQueue.count()).toBe(1)
  })
})

const localDelete = async (id: string) => {
  const now = Date.now() + 1
  await db.transaction('rw', db.settings, db.syncQueue, async () => {
    const p = (await db.settings.get(id))!
    await db.settings.put({ ...p, deletedAt: now, updatedAt: now, version: p.version + 1, dirty: 1 })
    await db.syncQueue.where('[table+recordId]').equals(['settings', id]).delete()
    await db.syncQueue.add({ table: 'settings', recordId: id, op: 'delete', createdAt: now })
  })
}

describe('conflict edge cases', () => {
  beforeEach(async () => { await bindUser('u1') })
  it('simultaneous writes from three devices converge on the newest, preserving losers', async () => {
    srv.external('app', 'B', 1000); srv.external('app', 'C', 2000)        // two other devices, same base
    await db.settings.put({ id: 'app', value: 'A', createdAt: 1, updatedAt: 1500, version: 1, dirty: 1 })
    await db.syncQueue.add({ table: 'settings', recordId: 'app', op: 'put', createdAt: 1 })
    await syncNow(srv)
    expect((await db.settings.get('app'))!.value).toBe('C')               // newest (2000) wins everywhere
    expect(srv.rows.get('settings/app')!.data.value).toBe('C')
    expect(await db.conflicts.count()).toBe(1)                            // A (1500) kept for restore
  })
  it('local delete vs newer remote edit: edit wins, tombstone kept for restore', async () => {
    await saveSetting('app', 'v'); await syncNow(srv)
    await localDelete('app'); srv.external('app', 'edited', Date.now() + 60_000)
    await syncNow(srv)
    const r = (await db.settings.get('app'))!; expect(r.deletedAt).toBeUndefined(); expect(r.value).toBe('edited')
    expect((await db.conflicts.toArray())[0].deletedAt).toBeDefined()
  })
  it('local delete vs older remote edit: delete wins and propagates', async () => {
    await saveSetting('app', 'v'); await syncNow(srv)
    srv.external('app', 'old-edit', 1); await localDelete('app'); await syncNow(srv)
    expect(srv.rows.get('settings/app')!.deleted_at).not.toBeNull(); expect(await db.syncQueue.count()).toBe(0)
  })
  it('remote delete applies to a clean local record; newer local edit beats remote delete', async () => {
    await saveSetting('a', 1); await saveSetting('b', 1); await syncNow(srv)
    for (const id of ['a', 'b']) srv.rows.set(`settings/${id}`, { ...srv.rows.get(`settings/${id}`)!, deleted_at: 5, client_updated_at: 5, rev: 9, change_seq: ++srv.seq })
    await saveSetting('b', 'revived')
    await syncNow(srv)
    expect((await db.settings.get('a'))!.deletedAt).toBe(5)
    expect((await db.settings.get('b'))!.deletedAt).toBeUndefined(); expect(srv.rows.get('settings/b')!.deleted_at).toBeNull()
  })
  it('duplicate retry after a lost response does not duplicate or conflict', async () => {
    await saveSetting('app', 'x')
    let dropped = false
    const flaky: Remote = { pull: (a, l) => srv.pull(a, l), push: async (i, d) => { const r = await srv.push(i, d); if (!dropped) { dropped = true; throw new NetworkError('response lost') } return r } }
    expect((await syncNow(flaky)).phase).toBe('offline')
    expect(srv.rows.get('settings/app')!.rev).toBe(1); expect(await db.syncQueue.count()).toBe(1)
    const r = await syncNow(flaky)
    expect(r.phase).toBe('idle'); expect(r.conflicts).toBe(0); expect(srv.rows.get('settings/app')!.rev).toBe(1)
    expect(srv.losers).toHaveLength(0); expect(await db.syncQueue.count()).toBe(0)
  })
  it('edit made while a push is in flight is not lost or marked clean', async () => {
    await saveSetting('app', 'first'); let edited = false
    const racing: Remote = { pull: (a, l) => srv.pull(a, l), push: async (i, d) => {
      const r = await srv.push(i, d); if (!edited) { edited = true; await new Promise((x) => setTimeout(x, 2)); await saveSetting('app', 'second') } return r } }
    await syncNow(racing)
    expect(srv.rows.get('settings/app')!.data.value).toBe('second'); expect((await db.settings.get('app'))!.dirty).toBe(0)
    expect(await db.syncQueue.count()).toBe(0); expect(await db.conflicts.count()).toBe(0)
  })
})

describe('pull cursor', () => {
  beforeEach(async () => { await bindUser('u1') })
  it('pages through everything and advances the cursor only past applied rows', async () => {
    for (let i = 0; i < 1100; i++) srv.external(`k${i}`, i, 10 + i)
    srv.failPullAfterPages = 1                                  // page 1 (500) ok, page 2 fails mid-pull
    expect((await syncNow(srv)).phase).toBe('offline')
    expect(await db.settings.count()).toBe(500); expect((await db.meta.get('cursor'))!.value).toBe(500)
    srv.failPullAfterPages = -1; await syncNow(srv)           // resume from cursor: nothing skipped
    expect(await db.settings.count()).toBe(1100); expect((await db.meta.get('cursor'))!.value).toBe(1100)
  })
  it('repeated pulls are idempotent and pick up new changes', async () => {
    srv.external('a', 1, 1); await syncNow(srv); srv.external('b', 2, 2); await syncNow(srv); await syncNow(srv)
    expect(await db.settings.count()).toBe(2)
  })
})

// Batch 6C-1/6C-2: supabase-js returns network failures as {error}; remote.ts wraps them, and the engine classifies them.
describe('error classification and propagation', () => {
  afterEach(() => vi.unstubAllGlobals())
  const failing = (e: () => Error): Remote => ({ push: async () => { throw e() }, pull: async () => [] })
  const queued = async () => { await bindUser('u1'); await saveSetting('app', 1) }
  const run = async (e: () => Error) => { await queued(); const r = await syncNow(failing(e)); expect(await db.syncQueue.count()).toBe(1); return r }

  it('plain-Error "TypeError: Failed to fetch" (as wrapped by supabase-js) is offline and keeps the write queued', async () => {
    const r = await run(() => new Error('TypeError: Failed to fetch'))
    expect(r.phase).toBe('offline'); expect(r.errorKind).toBe('network')
  })
  it('propagates the original reason into the final result', async () => {
    const r = await run(() => new Error('TypeError: Failed to fetch'))
    expect(r.error).toBe('TypeError: Failed to fetch')
  })
  it.each(['Load failed', 'FetchError: NetworkError when attempting to fetch resource.'])('Safari/Firefox network message %j is offline', async (m) => {
    expect((await run(() => new Error(m))).phase).toBe('offline')
  })
  it('an unrelated programming TypeError is NOT offline', async () => {
    const r = await run(() => new TypeError("Cannot read properties of undefined (reading 'id')"))
    expect(r.phase).toBe('error'); expect(r.errorKind).toBe('unknown'); expect(r.error).toContain('Cannot read properties')
  })
  it('auth failures stay distinct and keep their message', async () => {
    const r = await run(() => new AuthError('JWT expired'))
    expect(r.phase).toBe('auth'); expect(r.errorKind).toBe('auth'); expect(r.error).toBe('JWT expired')
  })
  it('server errors (5xx) are error/server, validation errors (22023) are error/validation, neither is offline', async () => {
    const s = await run(() => new RemoteError('upstream down', '', 503))
    expect(s.phase).toBe('error'); expect(s.errorKind).toBe('server'); expect(s.error).toBe('upstream down')
  })
  it('validation error', async () => {
    const r = await run(() => new RemoteError('invalid data', '22023', 400))
    expect(r.phase).toBe('error'); expect(r.errorKind).toBe('validation'); expect(r.error).toBe('invalid data')
  })
  it('keeps partial progress counts alongside the error (first op pushed, second fails)', async () => {
    await bindUser('u1'); await saveSetting('app', 1)
    const { createRecord } = await import('../db/records')
    await createRecord('tasks', { title: 't' } as never)
    let n = 0
    const flaky: Remote = { pull: async () => [], push: async (i, d) => { if (n++ === 1) throw new NetworkError('Failed to fetch'); return srv.push(i, d) } }
    const r = await syncNow(flaky)
    expect(r.phase).toBe('offline'); expect(r.pushed).toBe(1); expect(r.error).toBe('Failed to fetch'); expect(await db.syncQueue.count()).toBe(1)
  })
  it.each([
    [() => new RemoteError('invalid data', '22023', 400), 'validation'],
    [() => new RemoteError('upstream down', '', 503), 'server'],
    [() => new TypeError('x is not a function'), 'unknown'],
  ] as const)('connection drops mid-sync: %s keeps its own kind (%s)', async (make, kind) => {
    vi.stubGlobal('navigator', { onLine: true })
    const r = await run(() => { vi.stubGlobal('navigator', { onLine: false }); return make() })
    expect(navigator.onLine).toBe(false)
    expect(r.phase).toBe('error'); expect(r.errorKind).toBe(kind); expect(r.error).toBe(make().message)
  })
  it('starting offline keeps the phase, kind and reason, makes no request and keeps the queue', async () => {
    await queued(); vi.stubGlobal('navigator', { onLine: false })
    const r = await syncNow(srv)
    expect(r).toMatchObject({ phase: 'offline', errorKind: 'network', error: 'No internet connection' })
    expect(srv.pushes).toBe(0); expect(await db.syncQueue.count()).toBe(1)
  })
  it('going offline between coalesced passes keeps earlier progress and the network reason', async () => {
    await queued(); vi.stubGlobal('navigator', { onLine: true })
    const dropping: Remote = { push: (i, d) => srv.push(i, d), pull: async () => { vi.stubGlobal('navigator', { onLine: false }); return [] } }
    const first = syncNow(dropping); void syncNow(dropping) // second call requests one more pass
    expect(await first).toMatchObject({ phase: 'offline', errorKind: 'network', error: 'No internet connection', pushed: 1 })
  })
  it('a successful run after a failure carries no stale error', async () => {
    await queued(); await syncNow(failing(() => new NetworkError('Failed to fetch')))
    const r = await syncNow(srv)
    expect(r.phase).toBe('idle'); expect(r.error).toBeUndefined(); expect(r.errorKind).toBeUndefined()
  })
})
