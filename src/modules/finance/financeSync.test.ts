import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../../db/schema'
import { backups } from '../../db/backup'
import { addSavingsGoal, addTransaction, contribute, removeContribution, setBudget } from '../../db/financeRepo'
import { SYNCED_TABLES, bindUser, exportLocal, switchAccount, syncNow as syncAs } from '../../sync/engine'
import type { PushInput, PushResult, Remote, RemoteRow } from '../../sync/remote'
import { goalProgress } from './logic'

const syncNow = (r: Parameters<typeof syncAs>[0]) => syncAs(r, 'u1')

/** Minimal in-memory server with push_record() semantics (same shape as the engine tests' fake). Not a real Supabase. */
class FakeServer implements Remote {
  rows = new Map<string, RemoteRow>(); seq = 0
  private bump(i: PushInput, prev?: RemoteRow): RemoteRow {
    const row: RemoteRow = { table_name: i.table, id: i.id, data: i.data, client_updated_at: i.updatedAt, deleted_at: i.deletedAt ?? null, rev: (prev?.rev ?? 0) + 1, change_seq: ++this.seq }
    this.rows.set(`${i.table}/${i.id}`, row); return row
  }
  async push(i: PushInput): Promise<PushResult> {
    const cur = this.rows.get(`${i.table}/${i.id}`)
    if (!cur || cur.rev === i.baseRev) return { status: 'ok', row: this.bump(i, cur) }
    return i.updatedAt > cur.client_updated_at ? { status: 'won', row: this.bump(i, cur) } : { status: 'lost', row: cur }
  }
  async pull(after: number, limit: number) { return [...this.rows.values()].filter((r) => r.change_seq > after).sort((a, b) => a.change_seq - b.change_seq).slice(0, limit) }
  /** A write from "another device". */
  other(table: string, id: string, data: Record<string, unknown>, at: number, deletedAt?: number) {
    this.bump({ table, id, data: { createdAt: at, version: 1, ...data }, updatedAt: at, deletedAt }, this.rows.get(`${table}/${id}`))
  }
}

let srv: FakeServer
beforeEach(async () => { await db.delete(); await db.open(); await backups.snapshots.clear(); srv = new FakeServer() })
const FINANCE = ['finance_transactions', 'finance_budgets', 'finance_savings_goals', 'finance_savings_contributions']

describe('finance sync (fake remote; not real multi-device or account verification)', () => {
  it('registers every finance table, including contributions, for sync', () => {
    for (const t of FINANCE) expect(SYNCED_TABLES, t).toContain(t)
  })

  it('pushes new records of every finance table', async () => {
    await bindUser('u1')
    const t = await addTransaction({ type: 'expense', amountPaise: 12345, date: '2026-12-01', categoryId: 'food' })
    await setBudget('2026-12', undefined, 100000)
    const g = await addSavingsGoal({ name: 'Trip', targetPaise: 500000, openingPaise: 1000 })
    const c = (await contribute(g.id, 2500, '2026-12-02'))!
    const r = await syncNow(srv)
    expect(r.phase).toBe('idle'); expect(r.pushed).toBe(4); expect(await db.syncQueue.count()).toBe(0)
    expect(srv.rows.get(`finance_transactions/${t.id}`)!.data).toMatchObject({ amountPaise: 12345, type: 'expense' })
    expect(srv.rows.get('finance_budgets/2026-12:overall')!.data).toMatchObject({ month: '2026-12', amountPaise: 100000 })
    expect(srv.rows.get(`finance_savings_goals/${g.id}`)!.data).toMatchObject({ openingPaise: 1000 })
    const row = srv.rows.get(`finance_savings_contributions/${c.id}`)!
    expect(row.data).toMatchObject({ goalId: g.id, amountPaise: 2500, date: '2026-12-02' }); expect(row.deleted_at).toBeNull()
    expect((await db.finance_savings_contributions.get(c.id))!.dirty).toBe(0)
  })

  it('pulls contribution records created elsewhere and aggregates them with local ones (no lost additions)', async () => {
    await bindUser('u1')
    const g = await addSavingsGoal({ name: 'Trip', targetPaise: 100000, openingPaise: 0 })
    await syncNow(srv)
    // Offline here: add locally. Meanwhile another device adds two contributions to the same goal.
    await contribute(g.id, 1000); await contribute(g.id, 2000)
    srv.other('finance_savings_contributions', 'remote-1', { goalId: g.id, amountPaise: 4000, date: '2026-12-05' }, Date.now())
    srv.other('finance_savings_contributions', 'remote-2', { goalId: g.id, amountPaise: 8000, date: '2026-12-06' }, Date.now())
    const r = await syncNow(srv)
    expect(r.changedTables).toContain('finance_savings_contributions')
    const cs = await db.finance_savings_contributions.toArray()
    expect(cs).toHaveLength(4); expect(goalProgress(g, cs).saved).toBe(15000) // 1000+2000+4000+8000
    expect([...srv.rows.keys()].filter((k) => k.startsWith('finance_savings_contributions/'))).toHaveLength(4) // server has all four too
  })

  it('syncs a soft-deleted contribution as a tombstone, both pushing and pulling', async () => {
    await bindUser('u1')
    const g = await addSavingsGoal({ name: 'Trip', targetPaise: 100000, openingPaise: 0 })
    const keep = (await contribute(g.id, 3000))!, wrong = (await contribute(g.id, 9999))!
    await syncNow(srv)
    await removeContribution(wrong.id)
    await syncNow(srv)
    const tomb = srv.rows.get(`finance_savings_contributions/${wrong.id}`)!
    expect(tomb.deleted_at).toBeTruthy(); expect(tomb.rev).toBe(2); expect(srv.rows.get(`finance_savings_contributions/${keep.id}`)!.deleted_at).toBeNull()
    // Another device deletes the kept one: the tombstone is pulled and the total drops.
    const kr = srv.rows.get(`finance_savings_contributions/${keep.id}`)!
    srv.other('finance_savings_contributions', keep.id, kr.data, Date.now() + 5000, Date.now() + 5000)
    await syncNow(srv)
    const local = (await db.finance_savings_contributions.get(keep.id))!
    expect(local.deletedAt).toBeTruthy()
    expect(goalProgress(g, (await db.finance_savings_contributions.toArray())).saved).toBe(0)
  })

  it('includes finance records (and tombstones) in the local export and account-switch backup', async () => {
    await bindUser('u1', 'a@x.com')
    const t = await addTransaction({ type: 'income', amountPaise: 5000, date: '2026-12-01', categoryId: 'salary' })
    await setBudget('2026-12', 'food', 700)
    const g = await addSavingsGoal({ name: 'Trip', targetPaise: 9000, openingPaise: 0 })
    const c1 = (await contribute(g.id, 100))!, c2 = (await contribute(g.id, 200))!
    await removeContribution(c2.id)
    const exp = await exportLocal()
    for (const name of FINANCE) expect(Object.keys(exp.tables), name).toContain(name)
    expect(exp.tables.finance_transactions.map((x) => (x as { id: string }).id)).toEqual([t.id])
    expect(exp.tables.finance_savings_contributions).toHaveLength(2)
    expect((exp.tables.finance_savings_contributions as { id: string; deletedAt?: number }[]).find((x) => x.id === c2.id)!.deletedAt).toBeTruthy()
    expect(exp.pendingQueue.length).toBeGreaterThanOrEqual(5)

    const before = (await switchAccount('u2', 'b@x.com'))! // backs up first, then clears
    expect(before.tables.finance_savings_contributions).toHaveLength(2)
    const [snap] = await backups.snapshots.toArray()
    expect(snap.reason).toBe('account-switch')
    const saved = snap.payload.tables
    expect(saved.finance_transactions).toHaveLength(1); expect(saved.finance_budgets).toHaveLength(1)
    expect(saved.finance_savings_goals).toHaveLength(1); expect(saved.finance_savings_contributions).toHaveLength(2)
    expect((saved.finance_savings_contributions as { id: string }[]).map((x) => x.id).sort()).toEqual([c1.id, c2.id].sort())
    for (const name of FINANCE) expect(await db.table(name).count(), `${name} cleared locally`).toBe(0)
  })
})
