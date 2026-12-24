import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRecord, updateRecord, type Body } from '../db/records'
import { db, type TaskRecord } from '../db/schema'
import { syncStatus } from '../stores/syncStatus'
import { bindUser, exportLocal, HELD_RETRY_MS, heldOps, retryHeld, syncNow } from './engine'
import { AuthError, NetworkError, RemoteError, type PushInput, type Remote, type RemoteRow } from './remote'

const task = (title: string) => ({ title, priority: 'low', status: 'pending', context: 'general' }) as Body<TaskRecord>
const invalid = () => new RemoteError('invalid data', '22023', 400)
/** Accepts everything except ids listed in `bad`; serves `incoming` on pull. */
function server(bad: Record<string, () => Error> = {}, incoming: RemoteRow[] = []) {
  const sent: string[] = []
  const remote: Remote = {
    push: async (i: PushInput) => {
      sent.push(i.id); if (bad[i.id]) throw bad[i.id]()
      return { status: 'ok', row: { table_name: i.table, id: i.id, data: i.data, client_updated_at: i.updatedAt, deleted_at: null, rev: 1, change_seq: sent.length } }
    },
    pull: async (after) => incoming.filter((r) => r.change_seq > after),
  }
  return { remote, sent, bad }
}
const cloudRow: RemoteRow = { table_name: 'tasks', id: 'cloud', data: { ...task('c'), createdAt: 1, version: 1 }, client_updated_at: 1, deleted_at: null, rev: 1, change_seq: 99 }
const run = (r: Remote) => syncNow(r, 'u')
const add = (...ids: string[]) => Promise.all(ids.map((id) => createRecord<TaskRecord>('tasks', task(id), id)))

beforeEach(async () => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(1000); await db.delete(); await db.open(); await bindUser('u') })
afterEach(() => vi.useRealTimers())

describe('stuck queue recovery', () => {
  it('a record the server rejects is held: later records and pulls still go through, and it is not lost', async () => {
    await add('bad'); await add('good'); const s = server({ bad: invalid }, [cloudRow])
    expect(await run(s.remote)).toMatchObject({ phase: 'idle', pushed: 1, pulled: 1 })
    expect(await heldOps()).toMatchObject([{ recordId: 'bad', error: 'invalid data' }])
    expect(await db.tasks.get('bad')).toMatchObject({ title: 'bad', dirty: 1 })
    expect((await exportLocal()).pendingQueue).toMatchObject([{ recordId: 'bad' }])
    await run(s.remote); expect(s.sent).toEqual(['bad', 'good']) // no retry loop
  })
  it('is retried after an hour, on request, or when the record is edited, and uploads once', async () => {
    await add('bad'); const s = server({ bad: invalid }); await run(s.remote)
    vi.setSystemTime(1000 + HELD_RETRY_MS); await run(s.remote); expect(s.sent).toEqual(['bad', 'bad'])
    await retryHeld(); await run(s.remote); expect(s.sent).toHaveLength(3); expect(await heldOps()).toHaveLength(1)
    delete s.bad.bad; await updateRecord<TaskRecord>('tasks', 'bad', { title: 'fixed' }); expect(await heldOps()).toHaveLength(0)
    await run(s.remote); await run(s.remote)
    expect(s.sent).toHaveLength(4); expect(await db.syncQueue.count()).toBe(0); expect((await db.tasks.get('bad'))!.dirty).toBe(0)
  })
  it('an outage answering HTTP 500 for everything holds nothing and the queue drains once it ends', async () => {
    await add('a', 'b', 'c')
    const down = () => new RemoteError('internal error', 'XX000', 500), s = server({ a: down, b: down, c: down }, [cloudRow])
    for (let i = 0; i < 30; i++) expect(await run(s.remote)).toMatchObject({ phase: 'error', errorKind: 'server', pushed: 0, pulled: i ? 0 : 1 })
    expect(await heldOps()).toHaveLength(0); expect(await db.syncQueue.count()).toBe(3); expect(new Set(s.sent)).toEqual(new Set(['a']))
    for (const k of Object.keys(s.bad)) delete s.bad[k]
    expect(await run(s.remote)).toMatchObject({ phase: 'idle', pushed: 3 }); expect(await db.syncQueue.count()).toBe(0)
  })
  it.each(['22001', '23505', '54000', '413'])('holds a record-specific failure: %s', async (code) => {
    await add('a'); const s = server({ a: () => (code === '413' ? new RemoteError('too large', '', 413) : new RemoteError('bad', code, 400)) })
    await run(s.remote); expect(await heldOps()).toHaveLength(1)
  })
  it.each([
    ['offline', () => new NetworkError('x')], ['auth', () => new AuthError('x')],
    ['permission', () => new RemoteError('denied', '42501', 403)], ['missing function', () => new RemoteError('no function', 'PGRST202', 404)],
    ['service unavailable', () => new RemoteError('down', '', 503)], ['rate limit', () => new RemoteError('slow', '', 429)],
  ])('a failure that would hit every record holds nothing: %s', async (_n, err) => {
    await add('a'); const s = server({ a: err })
    for (let i = 0; i < 6; i++) await run(s.remote)
    expect(await heldOps()).toHaveLength(0); expect(await db.syncQueue.count()).toBe(1)
  })
})

describe('sync status wording', () => {
  const s = (o: Partial<Parameters<typeof syncStatus>[0]>) => syncStatus({ state: 'synced', pending: 0, held: 0, ...o }).label
  it('names each state', () => {
    expect([s({}), s({ state: 'syncing' }), s({ state: 'offline' }), s({ state: 'auth' }), s({ state: 'error', errorKind: 'permission' }), s({ state: 'error', errorKind: 'server' }), s({ held: 1, pending: 1 }), s({ state: 'error', errorKind: 'unknown' })])
      .toEqual(['Synced', 'Syncing…', 'Offline', 'Sign in again', 'Permission denied', 'Server problem', '1 needs attention', 'Sync problem'])
  })
})
