import 'fake-indexeddb/auto'
import { createClient } from '@supabase/supabase-js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Snapshot } from '../db/backup'
import { createRecord, type Body } from '../db/records'
import { db, type TaskRecord } from '../db/schema'
import { saveSetting } from '../db/settingsRepo'
import { bindUser, dismissConflict, getMeta, restoreConflict, switchAccount, syncNow } from './engine'
import { adoptOwner, forgetPageOwner, isPageStale, setPageSession, SWITCH_LOCK, SWITCH_LOCK_MS } from '../db/owner'
import { discardFocus, finishFocus, getActiveFocus, pauseFocus, resumeFocus, startFocus } from '../db/productivityRepo'
import { parseBackup } from '../db/backupSchema'
import { applyRestore } from './restore'
import { exportLocal, SYNCED_TABLES } from './engine'
import { AuthError, NetworkError, supabaseRemote, type PushInput, type PushResult, type Remote, type RemoteRow } from './remote'

const snap = vi.hoisted(() => ({ before: null as null | (() => Promise<void>), after: null as null | (() => Promise<void>) }))
vi.mock('../db/backup', async (orig) => {
  const m = await orig<typeof import('../db/backup')>()
  return { ...m, saveSnapshot: async (s: Omit<Snapshot, 'id'>) => { const b = snap.before; snap.before = null; await b?.(); const id = await m.saveSnapshot(s); const f = snap.after; snap.after = null; await f?.(); return id } }
})
const { backups } = await import('../db/backup')

const deferred = <T = void>() => { let resolve!: (v: T) => void, reject!: (e: Error) => void; const promise = new Promise<T>((a, b) => { resolve = a; reject = b }); return { promise, resolve, reject } }
/** One account's server-side store, mirroring push_record(). */
class Account implements Remote {
  rows = new Map<string, RemoteRow>(); seq = 0; pushes: string[] = []
  put(table: string, id: string, data: Record<string, unknown>, at: number, del: number | null = null) {
    const k = `${table}/${id}`, row = { table_name: table, id, data, client_updated_at: at, deleted_at: del, rev: (this.rows.get(k)?.rev ?? 0) + 1, change_seq: ++this.seq }
    this.rows.set(k, row); return row
  }
  async push(i: PushInput): Promise<PushResult> {
    this.pushes.push(`${i.table}/${i.id}`)
    const cur = this.rows.get(`${i.table}/${i.id}`)
    if (!cur || cur.rev === i.baseRev) return { status: 'ok', row: this.put(i.table, i.id, i.data, i.updatedAt, i.deletedAt) }
    if (i.updatedAt > cur.client_updated_at) return { status: 'won', row: this.put(i.table, i.id, i.data, i.updatedAt, i.deletedAt) }
    return { status: 'lost', row: cur }
  }
  async pull(after: number, limit: number) { return [...this.rows.values()].filter((r) => r.change_seq > after).sort((a, b) => a.change_seq - b.change_seq).slice(0, limit) }
}
const setting = (value: unknown) => ({ value, createdAt: 1, version: 1 })
const task = (title: string) => ({ title, priority: 'low', status: 'pending', context: 'general' }) as Body<TaskRecord>
/** Everything an old request could damage. */
const state = async () => ({
  tables: Object.fromEntries(await Promise.all(['settings', 'tasks'].map(async (t) => [t, await db.table(t).toArray()]))),
  queue: await db.syncQueue.toArray(), conflicts: await db.conflicts.toArray(), cursor: await getMeta('cursor'), last: await getMeta('lastSyncedAt'), user: await getMeta('syncUserId'),
})
const held = (inner: Remote, what: 'push' | 'pull') => {
  const sent = deferred(), answer = deferred(); let first = true
  const hold = async <T,>(v: T) => { if (first) { first = false; sent.resolve(); await answer.promise } return v }
  const remote: Remote = { push: async (i, d) => { const r = await inner.push(i, d); return what === 'push' ? hold(r) : r }, pull: async (a, l) => { const r = await inner.pull(a, l); return what === 'pull' ? hold(r) : r } }
  return { remote, sent: sent.promise, release: answer.resolve, fail: answer.reject }
}

let A: Account, B: Account
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(1000)
  await db.delete(); await db.open(); await backups.snapshots.clear(); A = new Account(); B = new Account()
  await bindUser('A', 'a@x')
})
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); snap.before = snap.after = null; forgetPageOwner() })

describe('account isolation', () => {
  it('1 old pull: no A rows, cursor or lastSyncedAt in B', async () => {
    A.put('tasks', 'ta', task('secret') as never, 500); A.put('settings', 'app', setting('A'), 500)
    const h = held(A, 'pull'), run = syncNow(h.remote, 'A'); await h.sent
    await switchAccount('B', 'b@x'); const before = await state(); h.release(); await run
    expect(await state()).toEqual(before)
  })
  it('2 old pull vs B records with the same fixed id and pending ops', async () => {
    A.put('settings', 'app', setting('A'), 9000); A.put('tasks', 'ta', task('secret') as never, 500)
    const h = held(A, 'pull'), run = syncNow(h.remote, 'A'); await h.sent
    await switchAccount('B'); vi.setSystemTime(2000); await saveSetting('app', 'B'); await createRecord<TaskRecord>('tasks', task('b'), 'tb')
    const before = await state(); h.release(); await run
    expect(await state()).toEqual(before)
  })
  it.each(['ok', 'lost'])('3 old push answered %s: B untouched and B ops not sent through A', async (kind) => {
    await saveSetting('app', 'A'); if (kind === 'lost') A.put('settings', 'app', setting('W'), 9000)
    const h = held({ push: (i) => A.push(i), pull: async () => [] }, 'push'), run = syncNow(h.remote, 'A'); await h.sent
    await switchAccount('B'); vi.setSystemTime(2000); await saveSetting('app', 'B'); await createRecord<TaskRecord>('tasks', task('b'), 'tb')
    const before = await state(), pushes = [...A.pushes]; h.release(); await run
    expect(await state()).toEqual(before); expect(A.pushes).toEqual(pushes)
  })
  it('3b consequence: polluted rev makes B silently overwrite its own newer server row', async () => {
    A.put('settings', 'app', setting('x'), 1); A.put('settings', 'app', setting('x'), 2); await syncNow(A, 'A'); await saveSetting('app', 'A')
    for (let i = 1; i <= 3; i++) B.put('settings', 'app', setting('B-other-device'), 7000 + i)
    let n = 0; const h = held({ push: (i) => { if (n++) throw new NetworkError('x'); return A.push(i) }, pull: async () => [] }, 'push'), run = syncNow(h.remote, 'A'); await h.sent
    await switchAccount('B'); vi.setSystemTime(2000); await saveSetting('app', 'B-old-local'); h.release(); await run
    await syncNow(B, 'B')
    expect(B.rows.get('settings/app')!.data.value).toBe('B-other-device')
  })
  it('4 A -> B -> A: the old pull stays dead', async () => {
    for (let i = 0; i < 5; i++) A.put('tasks', `t${i}`, task(`${i}`) as never, 500)
    await db.meta.put({ key: 'cursor', value: 3 })
    const h = held(A, 'pull'), run = syncNow(h.remote, 'A'); await h.sent
    await switchAccount('B'); await switchAccount('A'); const before = await state(); h.release(); await run
    expect(await state()).toEqual(before)
    await syncNow(A, 'A'); expect(await db.tasks.count()).toBe(5)
  })
  it('4b A -> B -> A: a new A run does not join the old one', async () => {
    A.put('tasks', 't', task('t') as never, 500)
    const h = held(A, 'pull'); void syncNow(h.remote, 'A'); await h.sent
    await switchAccount('B'); await switchAccount('A')
    const r = await syncNow(A, 'A') // joining the held run would time the test out
    h.release(); expect(r).toMatchObject({ phase: 'idle', pulled: 1 })
  })
  it('6 hung old request does not block B; its failure is not reported to B', async () => {
    const h = held(A, 'pull'), old = syncNow(h.remote, 'A'); await h.sent
    await switchAccount('B'); await createRecord<TaskRecord>('tasks', task('b'), 'tb')
    const r = await syncNow(B, 'B') // completes while the old request is still unanswered
    h.fail(new AuthError('A expired')); await old
    expect(r).toMatchObject({ phase: 'idle', pushed: 1 }); expect(await db.syncQueue.count()).toBe(0); expect([...B.rows.keys()]).toEqual(['tasks/tb'])
  })
  it('6b old failure leaves B queue alone', async () => {
    await saveSetting('app', 'A')
    const h = held(A, 'push'), old = syncNow(h.remote, 'A'); await h.sent
    await switchAccount('B'); await saveSetting('app', 'B'); const before = await state(); h.fail(new NetworkError('x')); await old; expect(await state()).toEqual(before)
  })
  it('7 local edit while the backup is being saved ends up in the backup', async () => {
    await createRecord<TaskRecord>('tasks', task('v1'), 't')
    // A writer that bypasses the lock (e.g. a tab still running the previous version of the app).
    snap.after = async () => { await db.tasks.update('t', { title: 'v2' }); await db.syncQueue.add({ table: 'tasks', recordId: 't', op: 'put', createdAt: 1 }) }
    const exp = (await switchAccount('B'))!; const all = await backups.snapshots.toArray()
    expect((exp.tables.tasks[0] as TaskRecord).title).toBe('v2'); expect((all.at(-1)!.payload.tables.tasks[0] as TaskRecord).title).toBe('v2'); expect(await db.tasks.count()).toBe(0)
  })
  it('7b backup failure: nothing cleared, still owned by A', async () => {
    await createRecord<TaskRecord>('tasks', task('v1'), 't'); const before = await state()
    snap.before = async () => { throw new Error('quota') }
    await expect(switchAccount('B')).rejects.toThrow('quota'); expect(await state()).toEqual(before)
  })
  it('8 confirming the same switch again in a second tab does not clear B', async () => {
    await switchAccount('B'); await createRecord<TaskRecord>('tasks', task('b'), 'tb'); const before = await state()
    await switchAccount('B'); expect(await state()).toEqual(before)
  })
  it('9 restoreConflict straddling a switch does not write A data into B', async () => {
    const id = (await db.conflicts.add({ table: 'tasks', recordId: 't', data: task('secret') as never, updatedAt: 1, at: 1 }))!
    await adoptOwner()
    snap.after = async () => { await expect(restoreConflict(id)).rejects.toThrow('being switched'); await expect(dismissConflict(id)).rejects.toThrow('being switched') }
    await switchAccount('B'); await restoreConflict(id); expect(await db.tasks.count()).toBe(0); expect(await db.syncQueue.count()).toBe(0)
  })
  it('10 session changes to B while an A run is going: A queue never reaches B cloud', async () => {
    const jwt = (u: string) => `${btoa('{"alg":"HS256"}')}.${btoa(JSON.stringify({ sub: u, exp: 9999999999 }))}.${btoa('sig')}`
    const cloud: Record<string, Account> = { A, B }, log: string[] = [], sent = deferred(), answer = deferred(); let first = true
    const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input), h = new Headers(init?.headers), json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { 'content-type': 'application/json' } })
      if (url.includes('/auth/v1/token')) { const u = JSON.parse(String(init!.body)).email; return json({ access_token: jwt(u), refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: 9999999999, user: { id: u, aud: 'authenticated', email: u } }) }
      if (url.includes('/auth/v1/logout')) return new Response(null, { status: 204 })
      const tok = h.get('authorization')!.slice(7), u = tok.includes('.') ? JSON.parse(atob(tok.split('.')[1])).sub as string : 'anon'
      if (u === 'anon') return json({ code: '42501', message: 'denied' }, 401)
      if (url.includes('/rpc/push_record')) { const b = JSON.parse(String(init!.body)); log.push(`push:${u}:${b.p_data.title}`); const r = await cloud[u].push({ table: b.p_table, id: b.p_id, data: b.p_data, updatedAt: b.p_updated_at, baseRev: b.p_base_rev ?? undefined }); if (first) { first = false; sent.resolve(); await answer.promise } return json(r) }
      const after = Number(new URL(url).searchParams.get('change_seq')!.slice(3)); log.push(`pull:${u}`); return json(await cloud[u].pull(after, 500))
    }) as typeof globalThis.fetch
    const sb = createClient('http://supabase.test', 'anon', { global: { fetch }, auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } })
    await sb.auth.signInWithPassword({ email: 'A', password: 'x' })
    await createRecord<TaskRecord>('tasks', task('A1'), 'a1'); await createRecord<TaskRecord>('tasks', task('A2'), 'a2'); B.put('tasks', 'b-cloud', { ...task('B-private'), createdAt: 1, version: 1 }, 5)
    const run = syncNow((supabaseRemote as (s: typeof sb, u: string) => Remote)(sb, 'A'), 'A'); await sent.promise
    await sb.auth.signInWithPassword({ email: 'B', password: 'x' }); answer.resolve(); await run
    expect(log).toEqual(['push:A:A1']); expect([...B.rows.keys()]).toEqual(['tasks/b-cloud']); expect(await db.tasks.get('b-cloud')).toBeUndefined(); expect(await db.syncQueue.count()).toBe(1)
  })
  it('5 normal push and pull', async () => { A.put('tasks', 'x', task('x') as never, 5); await saveSetting('app', 1); expect(await syncNow(A, 'A')).toMatchObject({ phase: 'idle', pushed: 1 }); expect(await db.tasks.count()).toBe(1); expect(await getMeta('cursor')).toBe(2) })
})

describe('writes around a switch', () => {
  const attempts = () => [
    () => saveSetting('app', 'x'), () => createRecord<TaskRecord>('tasks', task('x'), 'x'),
    () => startFocus({ kind: 'work', subject: 'x' }), () => pauseFocus(), () => resumeFocus(), () => discardFocus(), () => finishFocus(),
  ]
  it('are refused while the final backup runs, and allowed again after a failed switch', async () => {
    await adoptOwner()
    snap.before = async () => { for (const w of attempts()) await expect(w()).rejects.toThrow('being switched'); throw new Error('quota') }
    await expect(switchAccount('B')).rejects.toThrow('quota')
    await createRecord<TaskRecord>('tasks', task('after'), 'after'); expect(await db.tasks.count()).toBe(1); expect(await db.meta.get(SWITCH_LOCK)).toBeUndefined()
  })
  it('from a stale page are refused after another tab switched, including A -> B -> A', async () => {
    await adoptOwner(); await switchAccount('B'); expect(await isPageStale()).toBe(true)
    for (const w of attempts()) await expect(w()).rejects.toThrow('another tab')
    await switchAccount('A'); for (const w of attempts()) await expect(w()).rejects.toThrow('another tab')
    expect(await db.settings.count() + await db.tasks.count() + await db.syncQueue.count()).toBe(0); expect(await getActiveFocus()).toBeUndefined()
    await adoptOwner(); await saveSetting('app', 'fresh'); expect(await db.settings.count()).toBe(1)
  })
  it('a lock left by a killed tab expires', async () => {
    await db.meta.put({ key: SWITCH_LOCK, value: { token: 'dead', at: 1000 } })
    await expect(saveSetting('app', 1)).rejects.toThrow('being switched'); await expect(switchAccount('B')).rejects.toThrow('already switching')
    vi.setSystemTime(1000 + SWITCH_LOCK_MS); await saveSetting('app', 1); await switchAccount('B'); expect(await getMeta('syncUserId')).toBe('B')
  })
  it('overlapping switches: only one runs, and B data is never cleared by the other', async () => {
    await createRecord<TaskRecord>('tasks', task('a'), 'a')
    const r = await Promise.allSettled([switchAccount('B'), switchAccount('C')])
    expect(r.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']); expect(await backups.snapshots.count()).toBe(1)
  })
  it('a backup that does not read back correctly clears nothing', async () => {
    await createRecord<TaskRecord>('tasks', task('v1'), 't'); const before = await state()
    const real = backups.snapshots.get.bind(backups.snapshots)
    vi.spyOn(backups.snapshots, 'get').mockImplementation((async (id: number) => { const s = (await real(id))!; s.payload.tables.tasks = []; return s }) as never)
    await expect(switchAccount('B')).rejects.toThrow('could not be verified'); expect(await state()).toEqual(before)
  })
  it('a failed clear transaction leaves everything with A', async () => {
    await createRecord<TaskRecord>('tasks', task('v1'), 't'); const before = await state()
    vi.spyOn(db.conflicts, 'clear').mockRejectedValueOnce(new Error('disk'))
    await expect(switchAccount('B')).rejects.toThrow('disk'); expect(await state()).toEqual(before); expect(await db.meta.get(SWITCH_LOCK)).toBeUndefined()
  })
  it('concurrent first-time binding gives the data one owner', async () => {
    await db.delete(); await db.open(); await saveSetting('app', 1)
    const r = await Promise.all([bindUser('A'), bindUser('B')])
    expect(r.filter((x) => x === 'ok')).toHaveLength(1); expect(r.find((x) => x !== 'ok')).toMatchObject({ prevUserId: 'A' }); expect(await getMeta('syncUserId')).toBe('A')
  })
  it('a backup restore started for A does not land in B', async () => {
    await createRecord<TaskRecord>('tasks', task('a'), 'a')
    const file = await parseBackup(JSON.stringify(await exportLocal()), { knownTables: SYNCED_TABLES, dbVersion: db.verno })
    await db.tasks.clear(); snap.before = async () => { snap.before = null; await switchAccount('B') }
    await expect(applyRestore(file)).rejects.toThrow(/account on this device changed|switched/); expect(await db.tasks.count()).toBe(0)
  })
})

describe('focus timer at a switch', () => {
  type Sess = { id: string; subject: string; durationSec: number; endedAt: number }
  const focusIn = (snapshotIndex = 0) => backups.snapshots.toArray().then((s) => s[snapshotIndex].payload.tables.focus_sessions as Sess[])
  const expectGone = async () => {
    expect(await getActiveFocus()).toBeUndefined(); expect(await db.focus_sessions.count()).toBe(0); expect(await db.syncQueue.count()).toBe(0)
    await finishFocus(); expect(await db.focus_sessions.count()).toBe(0)
  }
  /** Everything about the timer a failed switch must not change. */
  const timerState = async () => ({ timer: await getActiveFocus(), sessions: await db.focus_sessions.toArray(), queue: await db.syncQueue.toArray(), user: await getMeta('syncUserId'), epoch: await getMeta('ownerEpoch') })
  const running = async () => { await startFocus({ kind: 'work', subject: 'A only' }); vi.setSystemTime(61_000) }
  const paused = async () => { await startFocus({ kind: 'work', subject: 'A only' }); vi.setSystemTime(31_000); await pauseFocus(); vi.setSystemTime(999_000) }

  it('running: saved into the outgoing backup, never visible to B', async () => {
    await running(); await switchAccount('B')
    expect(await focusIn()).toMatchObject([{ subject: 'A only', durationSec: 60 }]); await expectGone()
  })
  it('paused: paused time is excluded', async () => {
    await paused(); await switchAccount('B')
    expect(await focusIn()).toMatchObject([{ durationSec: 30 }]); await expectGone()
  })
  it('the backup that is verified contains the finished session and its queue op', async () => {
    await running(); await switchAccount('B'); const snapshot = (await backups.snapshots.toArray())[0]
    expect(snapshot.payload.counts?.focus_sessions).toBe(1); expect(snapshot.payload.pendingQueue).toMatchObject([{ table: 'focus_sessions', op: 'put' }]); expect(snapshot.unsynced).toBe(1)
  })
  it('already finished: not saved twice', async () => {
    await startFocus({ kind: 'work', subject: 'done' }); vi.setSystemTime(5000); await finishFocus(); await switchAccount('B')
    expect(await focusIn()).toHaveLength(1); await expectGone()
  })
  it.each([['running', running], ['paused', paused]])('%s timer + backup failure: timer and records untouched', async (_n, setup) => {
    await setup(); const before = await timerState(); snap.before = async () => { throw new Error('quota') }
    await expect(switchAccount('B')).rejects.toThrow('quota')
    expect(await timerState()).toEqual(before); expect(await db.focus_sessions.count()).toBe(0); expect(await db.meta.get(SWITCH_LOCK)).toBeUndefined()
  })
  it('running timer + backup that does not verify: timer untouched', async () => {
    await running(); const before = await timerState(); const real = backups.snapshots.get.bind(backups.snapshots)
    vi.spyOn(backups.snapshots, 'get').mockImplementation((async (id: number) => { const s = (await real(id))!; s.payload.tables.focus_sessions = []; return s }) as never)
    await expect(switchAccount('B')).rejects.toThrow('could not be verified'); expect(await timerState()).toEqual(before)
  })
  it('running timer + target account changes during the backup: timer untouched, and it keeps running afterwards', async () => {
    await running(); const before = await timerState(); let signedIn = true; snap.after = async () => { signedIn = false }
    await expect(switchAccount('B', 'b@x', async () => signedIn)).rejects.toThrow('signed-in account changed'); expect(await timerState()).toEqual(before)
    vi.setSystemTime(121_000); await pauseFocus(); expect(await getActiveFocus()).toMatchObject({ accumulatedMs: 120_000, resumedAt: null })
  })
  it('running timer + page session moves to another account during the backup: timer untouched', async () => {
    await running(); const before = await timerState(); setPageSession('B'); snap.after = async () => { setPageSession('C') }
    await expect(switchAccount('B')).rejects.toThrow('signed-in account changed'); expect(await timerState()).toEqual(before)
  })
  it.each([['running', running], ['paused', paused]])('%s timer + failure in the final transaction: timer untouched, nothing half cleared', async (_n, setup) => {
    await createRecord<TaskRecord>('tasks', task('keep'), 't'); await setup(); const before = { ...(await timerState()), tasks: await db.tasks.toArray() }
    vi.spyOn(db.conflicts, 'clear').mockRejectedValueOnce(new Error('disk'))
    await expect(switchAccount('B')).rejects.toThrow('disk')
    expect({ ...(await timerState()), tasks: await db.tasks.toArray() }).toEqual(before); expect(await db.meta.get(SWITCH_LOCK)).toBeUndefined()
  })
  it('a timer that changes between the backup and the clear is backed up again, never cleared unseen', async () => {
    await running(); snap.after = async () => { await db.meta.put({ key: 'activeFocus', value: { ...(await getActiveFocus())!, accumulatedMs: 5000 } }) } // a writer that bypasses the lock
    await switchAccount('B'); const all = await backups.snapshots.toArray()
    expect(all).toHaveLength(2); expect((all[1].payload.tables.focus_sessions as Sess[])[0].durationSec).toBe(65); await expectGone()
  })
  it('retry after a failed switch: one session, same id, correct duration', async () => {
    await running(); snap.before = async () => { throw new Error('quota') }; await expect(switchAccount('B')).rejects.toThrow('quota')
    vi.setSystemTime(91_000); await switchAccount('B'); const all = await backups.snapshots.toArray()
    expect(all).toHaveLength(1); expect(await focusIn()).toMatchObject([{ subject: 'A only', durationSec: 90 }]); await expectGone()
  })
  it('retry after a switch that failed after its backup was saved: both backups name the same session', async () => {
    await running(); vi.spyOn(db.conflicts, 'clear').mockRejectedValueOnce(new Error('disk')); await expect(switchAccount('B')).rejects.toThrow('disk')
    vi.setSystemTime(91_000); await switchAccount('B'); const [first, second] = await Promise.all([focusIn(0), focusIn(1)])
    expect(first).toHaveLength(1); expect(second).toHaveLength(1); expect(first[0].id).toBe(second[0].id); await expectGone()
  })
  it('restoring a backup from a failed switch, then finishing the same timer, leaves one session', async () => {
    await running(); vi.spyOn(db.conflicts, 'clear').mockRejectedValueOnce(new Error('disk')); await expect(switchAccount('B')).rejects.toThrow('disk')
    const file = await parseBackup(JSON.stringify((await backups.snapshots.toArray())[0].payload), { knownTables: SYNCED_TABLES, dbVersion: db.verno })
    vi.setSystemTime(121_000); await applyRestore(file)
    expect(await db.focus_sessions.count()).toBe(1); expect(await getActiveFocus()).toBeDefined()
    await finishFocus(); const all = await db.focus_sessions.toArray()
    expect(all).toHaveLength(1); expect(all[0].durationSec).toBe(120); expect(await db.syncQueue.where('table').equals('focus_sessions').count()).toBe(1)
  })
  it('an ordinary finish still saves one session with a stable id and no duplicate op', async () => {
    await running(); await finishFocus(); const [s] = await db.focus_sessions.toArray()
    expect(s).toMatchObject({ subject: 'A only', durationSec: 60, dirty: 1 }); expect(s.id).toMatch(/^focus:/); expect(await getActiveFocus()).toBeUndefined()
    expect(await db.syncQueue.where('table').equals('focus_sessions').count()).toBe(1)
  })
  it('a timer started before this change (no sid) is finalized under a stable id too', async () => {
    await db.meta.put({ key: 'activeFocus', value: { kind: 'work', subject: 'old', startedAt: 1000, accumulatedMs: 0, resumedAt: 1000 } }); vi.setSystemTime(61_000)
    await switchAccount('B'); expect(await focusIn()).toMatchObject([{ id: 'focus:1000', subject: 'old', durationSec: 60 }])
  })
  it('B never sees the timer or session, and its own timer is separate; A -> B -> A starts clean', async () => {
    await running(); await switchAccount('B'); await expectGone()
    await startFocus({ kind: 'study', subject: 'B only' }); vi.setSystemTime(121_000); await switchAccount('A'); const all = await backups.snapshots.toArray()
    expect(await getActiveFocus()).toBeUndefined(); expect((all[1].payload.tables.focus_sessions as Sess[]).map((x) => x.subject)).toEqual(['B only']); expect(all[0].userId).toBe('A'); expect(all[1].userId).toBe('B')
    expect(await db.focus_sessions.count()).toBe(0)
  })
})

describe('pushes across switches', () => {
  it('A -> B -> A: an old push answer is ignored and A can push again afterwards', async () => {
    await saveSetting('app', 'old')
    const h = held(A, 'push'), old = syncNow(h.remote, 'A'); await h.sent
    await switchAccount('B'); await switchAccount('A'); await createRecord<TaskRecord>('tasks', task('new'), 'n'); const before = await state()
    h.release(); await old; expect(await state()).toEqual(before)
    expect(await syncNow(A, 'A')).toMatchObject({ phase: 'idle' }); expect(await db.syncQueue.count()).toBe(0)
  })
  it('B pushes and pulls normally after a switch, and nothing of A is sent to B', async () => {
    await saveSetting('app', 'A'); await switchAccount('B'); await createRecord<TaskRecord>('tasks', task('b'), 'tb'); B.put('tasks', 'cloud', task('c') as never, 5)
    expect(await syncNow(B, 'B')).toMatchObject({ phase: 'idle', pushed: 1 }); expect(B.pushes).toEqual(['tasks/tb']); expect(await db.tasks.count()).toBe(2)
  })
  it('a run for an account that does not own the data does nothing', async () => {
    await saveSetting('app', 'A')
    expect(await syncNow(B, 'B')).toMatchObject({ phase: 'error' }); expect(B.pushes).toEqual([]); expect(await db.syncQueue.count()).toBe(1)
  })
})

/** A second page: its own module instances (so its own page identity) over the same database. */
async function openPage() {
  vi.resetModules()
  const owner = await import('../db/owner'), engine = await import('./engine'), settings = await import('../db/settingsRepo'), records = await import('../db/records'), schema = await import('../db/schema')
  return { ...owner, ...engine, ...settings, ...records, close: () => schema.db.close() }
}

describe('page identity', () => {
  const writes = () => [() => saveSetting('app', 'b'), () => createRecord<TaskRecord>('tasks', task('b'), 'b')]
  it('owner A, session B, before confirmation: settings and records writes are rejected', async () => {
    await adoptOwner(); setPageSession('B')
    for (const w of writes()) await expect(w()).rejects.toThrow('another account')
    expect(await db.settings.count() + await db.tasks.count() + await db.syncQueue.count()).toBe(0); expect(await getMeta('syncUserId')).toBe('A')
  })
  it('signed out and local-only pages keep saving', async () => {
    await adoptOwner(); setPageSession(null); await saveSetting('app', 'signed out, data still owned by A')
    await db.delete(); await db.open(); await adoptOwner(); await saveSetting('app', 'local only')
  })
  it('two pages start unowned, A binds first: the other page cannot write into A data', async () => {
    for (const other of ['B', null]) {
      await db.delete(); await db.open(); forgetPageOwner(); await adoptOwner(); setPageSession('A')
      const page = await openPage(); await page.adoptOwner(); page.setPageSession(other)
      await bindUser('A')
      await expect(page.saveSetting('app', 'x')).rejects.toThrow(/another (account|tab)/); await expect(page.createRecord('tasks', task('x'), 'x')).rejects.toThrow(/another (account|tab)/)
      expect(await page.isPageStale()).toBe(true); expect(await db.syncQueue.count()).toBe(0)
      await saveSetting('app', 'mine'); setPageSession(null); await saveSetting('app', 'still mine after sign-out')
      page.close()
    }
  })
  it('an owner change is noticed even if the epoch did not move', async () => {
    await adoptOwner(); await db.meta.put({ key: 'syncUserId', value: 'B' }); setPageSession('B')
    for (const w of writes()) await expect(w()).rejects.toThrow('another tab')
  })
  it('after a confirmed switch the switching page writes for B and other pages stay blocked', async () => {
    await adoptOwner(); setPageSession('A'); const page = await openPage(); await page.adoptOwner(); page.setPageSession('A')
    setPageSession('B'); await switchAccount('B'); await adoptOwner()
    await saveSetting('app', 'B'); await expect(page.saveSetting('app', 'stale')).rejects.toThrow('another tab')
    page.setPageSession('B'); await expect(page.saveSetting('app', 'stale')).rejects.toThrow('another tab')
    expect((await db.settings.get('app'))!.value).toBe('B'); page.close()
  })
  it.each(['pendingQueue', 'conflicts'] as const)('a backup whose %s differs in content, not count, clears nothing', async (part) => {
    await createRecord<TaskRecord>('tasks', task('v1'), 't'); await db.conflicts.add({ table: 'tasks', recordId: 't', data: { title: 'old' }, updatedAt: 1, at: 1 })
    const before = await state(), real = backups.snapshots.get.bind(backups.snapshots)
    vi.spyOn(backups.snapshots, 'get').mockImplementation((async (id: number) => { const s = (await real(id))!; (s.payload[part][0] as { table: string }).table = 'x'; return s }) as never)
    await expect(switchAccount('B')).rejects.toThrow('could not be verified'); expect(await state()).toEqual(before)
  })
})
