import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, type TaskRecord } from '../../db/schema'
import { addSavingsGoal, addTransaction, contribute, copyBudgetsFromPreviousMonth, editSavingsGoal, editTransaction, removeBudget, removeContribution, removeSavingsGoal, removeTransaction, setBudget } from '../../db/financeRepo'
import { SYNCED_TABLES } from '../../sync/engine'
import { categoriesOf, isCategoryFor } from './categories'
import { NEAR_LIMIT_PERCENT, openingOf, budgetStatus, contributionsOf, filterTransactions, goalProgress, monthBudgets, monthTotals, shiftMonth, sortGoals, spentByCategory, totals } from './logic'
import { formatPaise, paiseToInput, parseRupees } from './money'

beforeEach(async () => { await db.delete(); await db.open() })
const tx = (o: Partial<Parameters<typeof addTransaction>[0]> = {}) => addTransaction({ type: 'expense', amountPaise: 10000, date: '2026-12-15', categoryId: 'food', ...o })

describe('money', () => {
  it('converts rupees to integer paise without float error', () => {
    const p = (s: string) => { const r = parseRupees(s); return r.ok ? r.paise : r.error }
    expect(p('250')).toBe(25000); expect(p('249.5')).toBe(24950); expect(p('0.07')).toBe(7); expect(p('1,23,456.78')).toBe(12345678)
    expect(p('₹ 19.99')).toBe(1999); expect(p('.5')).toBe(50); expect(p('0.29')).toBe(29) // 0.29*100 is 28.999.. in floats
    expect(p('1.005')).toMatch(/two decimal/); expect(p('')).toMatch(/Enter an amount/)
  })
  it('accepts plain digits and valid Indian comma grouping', () => {
    const ok = (s: string) => { const r = parseRupees(s); return r.ok ? r.paise : `ERR ${r.error}` }
    expect(ok('1250000')).toBe(125000000); expect(ok('1,234')).toBe(123400); expect(ok('12,345')).toBe(1234500); expect(ok('1,23,456')).toBe(12345600)
    expect(ok('12,34,567.89')).toBe(123456789); expect(ok('1,00,00,000')).toBe(1000000000); expect(ok('₹1,250.50')).toBe(125050); expect(ok(' 99 ')).toBe(9900)
    expect(ok('5.')).toBe(500); expect(ok('0.5')).toBe(50); expect(ok('100.1')).toBe(10010)
  })
  it('rejects malformed comma grouping', () => {
    for (const s of ['1,2', '1,23', '1,2345', '12,3456', '1,234,567', '123,45', ',123', '1,,234', '1234,567', '1,234,', '12,34', '1,23,45', ',', '1 234', '1,234.5,6', '1.234,5']) {
      const r = parseRupees(s); expect(r.ok, s).toBe(false)
    }
    expect((parseRupees('1,2') as { error: string }).error).toMatch(/commas/)
  })
  it('enforces decimals, zero, negatives and the maximum amount', () => {
    expect(parseRupees('1.234').ok).toBe(false); expect(parseRupees('0.001').ok).toBe(false)
    expect(parseRupees('0.01')).toEqual({ ok: true, paise: 1 }); expect(parseRupees('0').ok).toBe(false); expect(parseRupees('0.00').ok).toBe(false)
    expect(parseRupees('-1').ok).toBe(false); expect(parseRupees('-0.5').ok).toBe(false); expect(parseRupees('+5').ok).toBe(false)
    expect(parseRupees('1,00,00,00,000')).toEqual({ ok: true, paise: 100_000_000_000 }) // exactly the cap (Rs 100 crore)
    expect(parseRupees('1,00,00,00,000.01').ok).toBe(false); expect(parseRupees('1,00,00,00,001').ok).toBe(false)
  })
  it('rejects zero, negative, non-numeric, non-finite and huge amounts', () => {
    for (const s of ['0', '0.00', '-5', 'abc', '1e5', 'NaN', 'Infinity', '1.2.3', '.', '99999999999999999999']) expect(parseRupees(s).ok, s).toBe(false)
    expect(parseRupees('0', { allowZero: true })).toEqual({ ok: true, paise: 0 })
  })
  it('formats paise as INR with lakh grouping and round-trips to input', () => {
    expect(formatPaise(123456)).toBe('₹1,234.56'); expect(formatPaise(1234567850)).toBe('₹1,23,45,678.50')
    expect(formatPaise(50000, true)).toBe('₹500'); expect(formatPaise(50050, true)).toBe('₹500.50'); expect(formatPaise(5)).toBe('₹0.05')
    expect(paiseToInput(12345)).toBe('123.45'); expect(paiseToInput(20000)).toBe('200')
  })
})

describe('transactions', () => {
  it('creates, edits and soft-deletes with sync metadata', async () => {
    const t = await tx({ note: '  lunch  ' })
    expect(t).toMatchObject({ type: 'expense', amountPaise: 10000, categoryId: 'food', note: 'lunch', dirty: 1, version: 1 })
    expect(await db.syncQueue.where('[table+recordId]').equals(['finance_transactions', t.id]).count()).toBe(1)
    await editTransaction(t.id, { amountPaise: 12550, type: 'income', categoryId: 'salary' })
    expect(await db.finance_transactions.get(t.id)).toMatchObject({ amountPaise: 12550, type: 'income', categoryId: 'salary', version: 2, note: 'lunch' })
    await editTransaction(t.id, { note: '' })
    expect((await db.finance_transactions.get(t.id))!.note).toBeUndefined()
    await removeTransaction(t.id)
    const gone = (await db.finance_transactions.get(t.id))!
    expect(gone.deletedAt).toBeTruthy(); expect(gone.dirty).toBe(1)
    expect(filterTransactions(await db.finance_transactions.toArray())).toHaveLength(0)
    expect(await db.syncQueue.where('[table+recordId]').equals(['finance_transactions', t.id]).count()).toBe(1) // coalesced
  })
  it('validates amount, date and category/type match', async () => {
    await expect(tx({ amountPaise: 0 })).rejects.toThrow(); await expect(tx({ amountPaise: -1 })).rejects.toThrow()
    await expect(tx({ amountPaise: 10.5 })).rejects.toThrow(); await expect(tx({ amountPaise: NaN })).rejects.toThrow()
    await expect(tx({ amountPaise: Infinity })).rejects.toThrow(); await expect(tx({ date: '2026-02-30' })).rejects.toThrow()
    await expect(tx({ categoryId: 'salary' })).rejects.toThrow() // income category on an expense
    const t = await tx()
    await expect(editTransaction(t.id, { type: 'income' })).rejects.toThrow() // food is not an income category
    await expect(editTransaction(t.id, { amountPaise: 0 })).rejects.toThrow()
    expect((await db.finance_transactions.get(t.id))!.amountPaise).toBe(10000) // unchanged after rejected edits
    expect(await db.finance_transactions.count()).toBe(1)
  })
  it('has separate built-in income and expense categories', () => {
    expect(categoriesOf('income').length).toBeGreaterThan(2); expect(categoriesOf('expense').length).toBeGreaterThan(5)
    expect(isCategoryFor('salary', 'income')).toBe(true); expect(isCategoryFor('salary', 'expense')).toBe(false)
  })
  it('calculates income, expense and net', async () => {
    await tx({ amountPaise: 30000 }); await tx({ amountPaise: 5050, categoryId: 'transport' })
    await tx({ type: 'income', amountPaise: 100000, categoryId: 'salary' })
    const gone = await tx({ amountPaise: 999999 }); await removeTransaction(gone.id)
    expect(totals(await db.finance_transactions.toArray())).toEqual({ income: 100000, expense: 35050, net: 64950, count: 3 })
  })
  it('filters by month (inclusive boundaries), type and category, newest first', async () => {
    await tx({ date: '2026-11-30' }); await tx({ date: '2026-12-01', amountPaise: 1 + 100 }); await tx({ date: '2026-12-31', categoryId: 'transport' })
    await tx({ date: '2027-01-01' }); await tx({ type: 'income', date: '2026-12-31', categoryId: 'salary' })
    const all = await db.finance_transactions.toArray()
    expect(filterTransactions(all, { month: '2026-12' })).toHaveLength(3)
    expect(filterTransactions(all, { month: '2026-12' }).map((t) => t.date)[0]).toBe('2026-12-31')
    expect(filterTransactions(all, { month: '2026-11' })).toHaveLength(1); expect(filterTransactions(all, { month: '2027-01' })).toHaveLength(1)
    expect(filterTransactions(all, { month: '2026-12', type: 'income' })).toHaveLength(1)
    expect(filterTransactions(all, { month: '2026-12', type: 'expense', categoryId: 'transport' })).toHaveLength(1)
    expect(filterTransactions(all, { month: '2026-12', type: 'all', categoryId: 'all' })).toHaveLength(3)
    expect(monthTotals(all, '2026-12').expense).toBe(101 + 10000)
  })
  it('shifts months across year boundaries', () => {
    expect(shiftMonth('2026-12', 1)).toBe('2027-01'); expect(shiftMonth('2027-01', -1)).toBe('2026-12'); expect(shiftMonth('2026-03', -14)).toBe('2025-01')
  })
})

describe('budgets', () => {
  it('upserts one budget per month and category (no duplicates)', async () => {
    await setBudget('2026-12', undefined, 5000000); await setBudget('2026-12', undefined, 6000000)
    await setBudget('2026-12', 'food', 800000); await setBudget('2026-12', 'food', 900000); await setBudget('2027-01', 'food', 1)
    const all = await db.finance_budgets.toArray()
    expect(all).toHaveLength(3)
    expect(all.find((b) => b.id === '2026-12:overall')).toMatchObject({ amountPaise: 6000000, version: 2 })
    expect(all.find((b) => b.id === '2026-12:food')!.amountPaise).toBe(900000)
    await expect(setBudget('2026-12', 'salary', 100)).rejects.toThrow(); await expect(setBudget('2026-12', undefined, 0)).rejects.toThrow()
    await expect(setBudget('2026-13', undefined, 100)).rejects.toThrow()
  })
  it('computes spent/remaining using expenses only, per category and overall', async () => {
    await tx({ amountPaise: 30000 }); await tx({ amountPaise: 20000, categoryId: 'transport' })
    await tx({ type: 'income', amountPaise: 900000, categoryId: 'salary' }); await tx({ amountPaise: 77700, date: '2027-01-02' })
    await setBudget('2026-12', undefined, 100000); await setBudget('2026-12', 'food', 25000); await setBudget('2026-12', 'transport', 50000)
    const mb = monthBudgets(await db.finance_budgets.toArray(), await db.finance_transactions.toArray(), '2026-12')
    expect(mb.overall).toMatchObject({ spent: 50000, limit: 100000, remaining: 50000, exceeded: false, over: 0 })
    const food = mb.categories.find((c) => c.budget.categoryId === 'food')!
    expect(food).toMatchObject({ spent: 30000, remaining: -5000, over: 5000, exceeded: true })
    expect(mb.categories[0].budget.categoryId).toBe('food') // most-used first
    expect(spentByCategory(await db.finance_transactions.toArray(), '2026-12')).toEqual({ food: 30000, transport: 20000 })
  })
  it('flags exceeded only when strictly over; near-limit before that', () => {
    const b = { amountPaise: 1000 } as never
    expect(NEAR_LIMIT_PERCENT).toBe(85)
    expect(budgetStatus(b, 849)).toMatchObject({ nearLimit: false, exceeded: false }) // below 85%
    expect(budgetStatus(b, 850)).toMatchObject({ nearLimit: true, exceeded: false, remaining: 150 }) // exactly 85%
    expect(budgetStatus(b, 851)).toMatchObject({ nearLimit: true, exceeded: false }) // above 85%
    expect(budgetStatus({ amountPaise: 3 } as never, 3)).toMatchObject({ nearLimit: true }); expect(budgetStatus({ amountPaise: 3 } as never, 2)).toMatchObject({ nearLimit: false }) // 2/3 = 66%
    expect(budgetStatus(b, 1000)).toMatchObject({ exceeded: false, remaining: 0, nearLimit: true, ratio: 1 })
    expect(budgetStatus(b, 1001)).toMatchObject({ exceeded: true, remaining: -1, over: 1, nearLimit: false })
    expect(budgetStatus(b, 100)).toMatchObject({ exceeded: false, nearLimit: false, remaining: 900 })
    expect(budgetStatus(b, 3000).ratio).toBe(3)
  })
  it('removes and revives a budget without duplicating, and copies from the previous month', async () => {
    await setBudget('2026-11', undefined, 5000); await setBudget('2026-11', 'food', 2000); await setBudget('2026-12', 'food', 9999)
    expect(await copyBudgetsFromPreviousMonth('2026-12')).toEqual({ copied: 1, skipped: 1 }) // food already set in December
    expect((await db.finance_budgets.get('2026-12:food'))!.amountPaise).toBe(9999)
    expect((await db.finance_budgets.get('2026-12:overall'))!.amountPaise).toBe(5000)
    await removeBudget('2026-12', 'food')
    expect(monthBudgets(await db.finance_budgets.toArray(), [], '2026-12').categories).toHaveLength(0)
    await setBudget('2026-12', 'food', 100)
    expect(await db.finance_budgets.count()).toBe(4)
    expect(await copyBudgetsFromPreviousMonth('2026-12')).toEqual({ copied: 0, skipped: 2 }) // everything already set
    expect(await copyBudgetsFromPreviousMonth('2026-02')).toEqual({ copied: 0, skipped: 0 }) // January has no budgets: nothing to copy
    await removeBudget('2026-11', 'food')
    expect(await copyBudgetsFromPreviousMonth('2027-03')).toEqual({ copied: 0, skipped: 0 }) // February empty
    expect(await db.finance_budgets.count()).toBe(4)
    expect((await db.finance_budgets.get('2026-12:food'))).toMatchObject({ amountPaise: 100, deletedAt: undefined })
  })
})

describe('savings goals and contributions', () => {
  const all = async () => ({ g: await db.finance_savings_goals.toArray(), c: await db.finance_savings_contributions.toArray() })
  it('derives progress from the opening amount plus live contribution records', async () => {
    const g = await addSavingsGoal({ name: ' Laptop ', targetPaise: 5000000, openingPaise: 1000000, targetDate: '2027-03-01' })
    expect(g.name).toBe('Laptop')
    expect(goalProgress(g, [], '2026-12-22')).toMatchObject({ saved: 1000000, ratio: 0.2, remaining: 4000000, complete: false, daysLeft: 69 })
    const c1 = (await contribute(g.id, 1250050, '2026-12-20'))!
    expect(c1).toMatchObject({ goalId: g.id, amountPaise: 1250050, date: '2026-12-20', dirty: 1 })
    expect((await db.finance_savings_goals.get(g.id))!.version).toBe(1) // the goal record itself is not written
    const { c } = await all()
    expect(goalProgress(g, c)).toMatchObject({ saved: 2250050 }); expect(goalProgress(g, c).ratio).toBeCloseTo(0.45001)
    await contribute(g.id, 3000000) // overshoot allowed: ratio caps at 1
    expect(goalProgress(g, (await all()).c)).toMatchObject({ ratio: 1, remaining: 0, complete: true, daysLeft: undefined })
    await editSavingsGoal(g.id, { targetPaise: 9000000 }) // raising the target reopens it; contributions untouched
    const g2 = (await db.finance_savings_goals.get(g.id))!
    expect(goalProgress(g2, (await all()).c).complete).toBe(false); expect((await all()).c).toHaveLength(2)
    await editSavingsGoal(g.id, { targetDate: undefined })
    expect((await db.finance_savings_goals.get(g.id))!.targetDate).toBeUndefined()
  })
  it('rapid contributions each create a record; none is lost', async () => {
    const g = await addSavingsGoal({ name: 'x', targetPaise: 100000000, openingPaise: 0 })
    await Promise.all(Array.from({ length: 25 }, (_, i) => contribute(g.id, 100 + i)))
    const { c } = await all()
    expect(c).toHaveLength(25); expect(new Set(c.map((x) => x.id)).size).toBe(25)
    expect(goalProgress(g, c).saved).toBe(25 * 100 + (24 * 25) / 2)
    expect(await db.syncQueue.where('table').equals('finance_savings_contributions').count()).toBe(25)
  })
  it('soft-deleting a contribution corrects the total, keeps a tombstone and leaves the others', async () => {
    const g = await addSavingsGoal({ name: 'x', targetPaise: 10000, openingPaise: 500 })
    const a = (await contribute(g.id, 1000))!, b = (await contribute(g.id, 2000))!
    await removeContribution(a.id)
    const row = (await db.finance_savings_contributions.get(a.id))!
    expect(row.deletedAt).toBeTruthy(); expect(row.dirty).toBe(1)
    const { c } = await all()
    expect(goalProgress(g, c).saved).toBe(2500); expect(contributionsOf(c, g.id).map((x) => x.id)).toEqual([b.id])
    expect(await removeContribution('nope')).toBeUndefined()
  })
  it('aggregates per goal, ignores other goals and orphans of removed goals', async () => {
    const g1 = await addSavingsGoal({ name: 'a', targetPaise: 10000, openingPaise: 0 }), g2 = await addSavingsGoal({ name: 'b', targetPaise: 10000, openingPaise: 100 })
    await contribute(g1.id, 300); await contribute(g2.id, 700); await contribute(g1.id, 200)
    const { c } = await all()
    expect(goalProgress(g1, c).saved).toBe(500); expect(goalProgress(g2, c).saved).toBe(800)
    await removeSavingsGoal(g1.id)
    expect(await contribute(g1.id, 100)).toBeUndefined() // no contributions to a removed goal
    const { g, c: c2 } = await all()
    expect(sortGoals(g, c2).map((x) => x.id)).toEqual([g2.id]); expect(c2).toHaveLength(3) // contribution records are kept
  })
  it('validates goal and contribution input; sorts completed last', async () => {
    await expect(addSavingsGoal({ name: ' ', targetPaise: 100, openingPaise: 0 })).rejects.toThrow()
    await expect(addSavingsGoal({ name: 'x', targetPaise: 0, openingPaise: 0 })).rejects.toThrow()
    await expect(addSavingsGoal({ name: 'x', targetPaise: 100, openingPaise: -1 })).rejects.toThrow()
    const a = await addSavingsGoal({ name: 'a', targetPaise: 100, openingPaise: 100 }), b = await addSavingsGoal({ name: 'b', targetPaise: 100, openingPaise: 0 })
    await expect(contribute(b.id, 0)).rejects.toThrow(); await expect(contribute(b.id, 1.5)).rejects.toThrow(); await expect(contribute(b.id, 5, '2026-13-01')).rejects.toThrow()
    expect(await db.finance_savings_contributions.count()).toBe(0)
    const { g, c } = await all()
    expect(sortGoals(g, c).map((x) => x.id)).toEqual([b.id, a.id])
  })
})

describe('sync + schema', () => {
  it('registers the finance tables for sync', () => {
    for (const t of ['finance_transactions', 'finance_budgets', 'finance_savings_goals', 'finance_savings_contributions']) expect(SYNCED_TABLES).toContain(t)
  })
  it('opening v5 keeps existing v4 data intact and adds empty finance tables', async () => {
    await db.close(); await db.delete()
    const Dexie = (await import('dexie')).default
    const old = new Dexie('chimper')
    old.version(1).stores({ settings: 'id, updatedAt, dirty', syncQueue: '++seq, [table+recordId], createdAt', meta: 'key' })
    old.version(2).stores({ conflicts: '++id, [table+recordId], at' })
    old.version(3).stores({ tasks: 'id, dueDate, status, parentId, updatedAt, dirty', habits: 'id, updatedAt, dirty', habit_entries: 'id, habitId, date, updatedAt, dirty', goals: 'id, status, updatedAt, dirty', focus_sessions: 'id, date, taskId, updatedAt, dirty' })
    old.version(4).stores({ tasks: 'id, dueDate, status, parentId, projectId, updatedAt, dirty', projects: 'id, status, updatedAt, dirty', project_milestones: 'id, projectId, targetDate, updatedAt, dirty' })
    await old.open()
    const task: TaskRecord = { id: 't', createdAt: 1, updatedAt: 1, version: 1, dirty: 0, title: 'Keep me', priority: 'low', status: 'pending', context: 'work', projectId: 'p' }
    await old.table('tasks').put(task)
    await old.table('projects').put({ id: 'p', createdAt: 1, updatedAt: 1, version: 1, dirty: 0, name: 'Proj', status: 'active', priority: 'low' })
    await old.table('syncQueue').add({ table: 'tasks', recordId: 't', op: 'put', createdAt: 1 })
    old.close()
    await db.open()
    expect(await db.tasks.get('t')).toEqual(task)
    expect((await db.projects.get('p'))!.name).toBe('Proj'); expect(await db.syncQueue.count()).toBe(1)
    expect(await db.finance_transactions.count()).toBe(0); expect(await db.finance_budgets.count()).toBe(0); expect(await db.finance_savings_goals.count()).toBe(0); expect(await db.finance_savings_contributions.count()).toBe(0)
    await tx(); expect(await db.finance_transactions.count()).toBe(1)
  })
})

describe('v5 -> v6 upgrade (savings contributions)', () => {
  const sf = { createdAt: 1, updatedAt: 5, version: 3, rev: 2 }
  async function buildV5() {
    await db.close(); await db.delete()
    const Dexie = (await import('dexie')).default
    const old = new Dexie('chimper')
    old.version(1).stores({ settings: 'id, updatedAt, dirty', syncQueue: '++seq, [table+recordId], createdAt', meta: 'key' })
    old.version(2).stores({ conflicts: '++id, [table+recordId], at' })
    old.version(3).stores({ tasks: 'id, dueDate, status, parentId, updatedAt, dirty', habits: 'id, updatedAt, dirty', habit_entries: 'id, habitId, date, updatedAt, dirty', goals: 'id, status, updatedAt, dirty', focus_sessions: 'id, date, taskId, updatedAt, dirty' })
    old.version(4).stores({ tasks: 'id, dueDate, status, parentId, projectId, updatedAt, dirty', projects: 'id, status, updatedAt, dirty', project_milestones: 'id, projectId, targetDate, updatedAt, dirty' })
    // The v5 that shipped before contributions: three finance tables, goals carry a mutable `savedPaise`.
    old.version(5).stores({ finance_transactions: 'id, date, type, categoryId, updatedAt, dirty', finance_budgets: 'id, month, updatedAt, dirty', finance_savings_goals: 'id, updatedAt, dirty' })
    await old.open()
    await old.table('settings').put({ id: 'app', ...sf, dirty: 0, value: { accent: 'rose' } })
    await old.table('tasks').put({ id: 't1', ...sf, dirty: 0, title: 'Task', priority: 'low', status: 'pending', context: 'work', projectId: 'p1' })
    await old.table('projects').put({ id: 'p1', ...sf, dirty: 0, name: 'Proj', status: 'active', priority: 'low' })
    await old.table('finance_transactions').put({ id: 'tx1', ...sf, dirty: 0, type: 'expense', amountPaise: 12345, date: '2026-12-01', categoryId: 'food', note: 'x' })
    await old.table('finance_budgets').put({ id: '2026-12:overall', ...sf, dirty: 0, month: '2026-12', amountPaise: 500000 })
    await old.table('finance_savings_goals').bulkPut([
      { id: 'g1', ...sf, dirty: 0, name: 'Laptop', targetPaise: 5000000, savedPaise: 1234567, targetDate: '2027-03-01' },
      { id: 'g2', ...sf, dirty: 0, name: 'Empty', targetPaise: 1000, savedPaise: 0 },
      { id: 'g3', ...sf, dirty: 0, name: 'Removed', targetPaise: 1000, savedPaise: 700, deletedAt: 9 },
    ])
    await old.table('syncQueue').bulkAdd([{ table: 'tasks', recordId: 't1', op: 'put', createdAt: 1 }, { table: 'finance_savings_goals', recordId: 'g1', op: 'put', createdAt: 1 }])
    old.close()
  }
  it('migrates savedPaise into openingPaise once, keeps all other data, and totals stay correct', async () => {
    await buildV5()
    await db.open()
    const g1 = (await db.finance_savings_goals.get('g1'))! as unknown as Record<string, unknown>
    expect(g1).toMatchObject({ name: 'Laptop', targetPaise: 5000000, targetDate: '2027-03-01', openingPaise: 1234567, dirty: 1, version: 4, rev: 2, createdAt: 1 })
    expect('savedPaise' in g1).toBe(false)
    expect(await db.finance_savings_goals.get('g2')).toMatchObject({ openingPaise: 0 })
    expect(await db.finance_savings_goals.get('g3')).toMatchObject({ openingPaise: 700, deletedAt: 9 }) // tombstone kept, value kept
    expect(await db.finance_savings_contributions.count()).toBe(0)
    // totals: exactly the old saved amount, then plus new contributions (no double counting)
    const goal = (await db.finance_savings_goals.get('g1'))!
    expect(goalProgress(goal, []).saved).toBe(1234567)
    await contribute('g1', 5000)
    expect(goalProgress(goal, await db.finance_savings_contributions.toArray()).saved).toBe(1239567)
    // other data untouched
    expect(await db.settings.get('app')).toMatchObject({ value: { accent: 'rose' }, updatedAt: 5, dirty: 0 })
    expect(await db.tasks.get('t1')).toMatchObject({ title: 'Task', projectId: 'p1', updatedAt: 5, dirty: 0 })
    expect((await db.projects.get('p1'))!.name).toBe('Proj')
    expect(await db.finance_transactions.get('tx1')).toMatchObject({ amountPaise: 12345, note: 'x', updatedAt: 5, dirty: 0 })
    expect(await db.finance_budgets.get('2026-12:overall')).toMatchObject({ amountPaise: 500000, updatedAt: 5, dirty: 0 })
    // sync queue: the pre-existing task op survives; each goal has exactly one op (coalesced), plus the new contribution op
    const q = await db.syncQueue.toArray()
    expect(q.filter((o) => o.table === 'tasks')).toHaveLength(1)
    for (const id of ['g1', 'g2', 'g3']) expect(q.filter((o) => o.table === 'finance_savings_goals' && o.recordId === id)).toHaveLength(1)
    expect(q.filter((o) => o.table === 'finance_savings_contributions')).toHaveLength(1)
  })
  it('does not migrate twice: reopening keeps values and does not re-add the old amount', async () => {
    await buildV5(); await db.open()
    await contribute('g1', 100)
    await db.close(); await db.open()
    expect((await db.finance_savings_goals.get('g1'))).toMatchObject({ openingPaise: 1234567, version: 4 })
    expect(goalProgress((await db.finance_savings_goals.get('g1'))!, await db.finance_savings_contributions.toArray()).saved).toBe(1234667)
  })
  it('editing a legacy v5-shaped goal normalises it to openingPaise without double-counting contributions', async () => {
    // A legacy row as pulled from a not-yet-upgraded device: `savedPaise`, no `openingPaise`.
    await db.finance_savings_goals.put({ id: 'lg', createdAt: 1, updatedAt: 1, version: 1, dirty: 0, rev: 1, name: 'Old', targetPaise: 100000, savedPaise: 40000 } as never)
    const legacy = (await db.finance_savings_goals.get('lg'))!
    await contribute('lg', 5000)
    const cs = () => db.finance_savings_contributions.toArray()
    expect(goalProgress(legacy, await cs()).saved).toBe(45000)
    expect(openingOf(legacy)).toBe(40000) // what the edit form pre-fills (paiseToInput -> '400')
    expect(paiseToInput(openingOf(legacy))).toBe('400')
    // Edit like the form does: opening field submitted unchanged.
    await editSavingsGoal('lg', { name: 'Old renamed', targetPaise: 100000, openingPaise: openingOf(legacy), targetDate: undefined })
    const g = (await db.finance_savings_goals.get('lg'))! as unknown as Record<string, unknown>
    expect(g).toMatchObject({ name: 'Old renamed', openingPaise: 40000, dirty: 1, version: 2, rev: 1 })
    expect(g.savedPaise).toBeUndefined()
    expect(goalProgress(g as never, await cs()).saved).toBe(45000) // not 85000 or 40000
    // A partial edit of another legacy goal (no openingPaise in the patch) also normalises instead of throwing.
    await db.finance_savings_goals.put({ id: 'lg2', createdAt: 1, updatedAt: 1, version: 1, dirty: 0, name: 'Two', targetPaise: 1000, savedPaise: 300 } as never)
    await editSavingsGoal('lg2', { targetPaise: 2000 })
    const g2 = (await db.finance_savings_goals.get('lg2'))! as unknown as Record<string, unknown>
    expect(g2).toMatchObject({ openingPaise: 300, targetPaise: 2000 }); expect(g2.savedPaise).toBeUndefined()
    // Editing the opening amount itself replaces it (contributions stay separate).
    await editSavingsGoal('lg', { openingPaise: 10000 })
    expect(goalProgress((await db.finance_savings_goals.get('lg'))!, await cs()).saved).toBe(15000)
  })
  it('a goal row pulled from a pre-v6 device (still carrying savedPaise) is read as its opening amount', () => {
    const legacy = { id: 'x', targetPaise: 1000, savedPaise: 400 } as never
    expect(goalProgress(legacy, [])).toMatchObject({ saved: 400, ratio: 0.4 })
  })
})
