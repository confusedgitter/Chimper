import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../db/schema'
import { saveSetting } from '../db/settingsRepo'
import { bindUser, syncNow, restoreConflict } from './engine'
import type { PushInput, PushResult, Remote, RemoteRow } from './remote'

/** In-memory server mirroring push_record() semantics from the SQL migration. */
class FakeServer implements Remote {
  rows = new Map<string, RemoteRow>(); seq = 0; down = false; losers: unknown[] = []
  private bump(i: PushInput, prev?: RemoteRow): RemoteRow {
    const row: RemoteRow = { table_name: i.table, id: i.id, data: i.data, client_updated_at: i.updatedAt, deleted_at: i.deletedAt ?? null, rev: (prev?.rev ?? 0) + 1, change_seq: ++this.seq }
    this.rows.set(`${i.table}/${i.id}`, row); return row
  }
  async push(i: PushInput): Promise<PushResult> {
    if (this.down) throw new TypeError('network')
    const cur = this.rows.get(`${i.table}/${i.id}`)
    if (!cur || cur.rev === i.baseRev) return { status: 'ok', row: this.bump(i, cur) }
    if (i.updatedAt > cur.client_updated_at) { this.losers.push(cur); return { status: 'won', row: this.bump(i, cur) } }
    this.losers.push(i); return { status: 'lost', row: cur }
  }
  async pull(after: number, limit: number) {
    if (this.down) throw new TypeError('network')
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
  it('switching accounts clears the previous local copy', async () => {
    await bindUser('u1'); await saveSetting('app', 1); await syncNow(srv)
    await bindUser('u2')
    expect(await db.settings.count()).toBe(0); expect(await db.syncQueue.count()).toBe(0)
  })
  it('never wipes unsynced data when re-binding the same user', async () => {
    await bindUser('u1'); srv.down = true; await saveSetting('app', 9); await bindUser('u1')
    expect(await db.settings.count()).toBe(1); expect(await db.syncQueue.count()).toBe(1)
  })
})
