import { db, type FinanceBudgetRecord, type FinanceSavingsContributionRecord, type FinanceSavingsGoalRecord, type FinanceTransactionRecord, type FinanceType } from './schema'
import { createRecord, deleteRecord, putRecord, updateRecord } from './records'
import { isCategoryFor } from '../modules/finance/categories'
import { dateKey } from '../lib/dates'
import { budgetId, openingOf, shiftMonth } from '../modules/finance/logic'
import { isValidPaise } from '../modules/finance/money'

const DATE = /^\d{4}-\d{2}-\d{2}$/
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/
function assertDate(d: string) {
  const [y, m, day] = d.split('-').map(Number)
  const t = new Date(y, m - 1, day)
  if (!DATE.test(d) || t.getFullYear() !== y || t.getMonth() !== m - 1 || t.getDate() !== day) throw new Error('Invalid date.')
}
const assertPaise = (n: unknown, allowZero = false) => { if (!isValidPaise(n, allowZero)) throw new Error('Amount must be a positive whole number of paise.') }
const cleanNote = (n?: string) => n?.trim() || undefined

// ---- Transactions ----
export type TxInput = { type: FinanceType; amountPaise: number; date: string; categoryId: string; note?: string }
function checkTx(t: Pick<TxInput, 'type' | 'amountPaise' | 'date' | 'categoryId'>) {
  assertPaise(t.amountPaise); assertDate(t.date)
  if (!isCategoryFor(t.categoryId, t.type)) throw new Error('Category does not match the transaction type.')
}
export async function addTransaction(b: TxInput) {
  checkTx(b)
  return createRecord<FinanceTransactionRecord>('finance_transactions', { ...b, note: cleanNote(b.note) })
}
export async function editTransaction(id: string, patch: Partial<TxInput>) {
  const prev = await db.finance_transactions.get(id)
  if (!prev || prev.deletedAt) return undefined
  const next = { ...prev, ...patch }
  checkTx(next)
  return updateRecord<FinanceTransactionRecord>('finance_transactions', id, { ...patch, ...('note' in patch ? { note: cleanNote(patch.note) } : {}) })
}
export const removeTransaction = (id: string) => deleteRecord('finance_transactions', id)

// ---- Budgets ----
/** Create or update the budget for (month, category). categoryId undefined = overall. Never duplicates; revives a removed one. */
export async function setBudget(month: string, categoryId: string | undefined, amountPaise: number) {
  if (!MONTH.test(month)) throw new Error('Invalid month.')
  assertPaise(amountPaise)
  if (categoryId && !isCategoryFor(categoryId, 'expense')) throw new Error('Budgets apply to expense categories.')
  return putRecord<FinanceBudgetRecord>('finance_budgets', budgetId(month, categoryId), { month, categoryId, amountPaise })
}
export const removeBudget = (month: string, categoryId?: string) => deleteRecord('finance_budgets', budgetId(month, categoryId))
export interface CopyResult { copied: number; skipped: number } // both 0 = the previous month had no budgets
/** Copy the previous month's live budgets into `month`, skipping any (month, category) that already has one. */
export async function copyBudgetsFromPreviousMonth(month: string): Promise<CopyResult> {
  const from = shiftMonth(month, -1)
  const [src, existing] = await Promise.all([db.finance_budgets.where('month').equals(from).toArray(), db.finance_budgets.where('month').equals(month).toArray()])
  const have = new Set(existing.filter((b) => !b.deletedAt).map((b) => b.categoryId ?? 'overall'))
  let copied = 0, skipped = 0
  for (const b of src.filter((x) => !x.deletedAt)) {
    if (have.has(b.categoryId ?? 'overall')) { skipped++; continue }
    await setBudget(month, b.categoryId, b.amountPaise); copied++
  }
  return { copied, skipped }
}

// ---- Savings goals ----
export type GoalInput = { name: string; targetPaise: number; openingPaise: number; targetDate?: string }
function checkGoal(g: GoalInput) {
  if (!g.name.trim()) throw new Error('Name is required.')
  assertPaise(g.targetPaise); assertPaise(g.openingPaise, true)
  if (g.targetDate) assertDate(g.targetDate)
}
export async function addSavingsGoal(b: GoalInput) {
  checkGoal(b)
  return createRecord<FinanceSavingsGoalRecord>('finance_savings_goals', { ...b, name: b.name.trim(), targetDate: b.targetDate || undefined })
}
/** Edits the goal's own fields only. Contributions are separate records and are never touched here. */
export async function editSavingsGoal(id: string, patch: Partial<GoalInput>) {
  const prev = await db.finance_savings_goals.get(id)
  if (!prev || prev.deletedAt) return undefined
  // A goal still in the pre-v6 shape (`savedPaise`, no `openingPaise`) is normalised on every edit: the legacy amount becomes
  // `openingPaise` (unless the patch sets it) and `savedPaise` is dropped, so it is never counted twice alongside contributions.
  const openingPaise = patch.openingPaise ?? openingOf(prev)
  checkGoal({ ...prev, ...patch, openingPaise })
  return updateRecord<FinanceSavingsGoalRecord>('finance_savings_goals', id, { ...patch, openingPaise, ...({ savedPaise: undefined } as object), ...(patch.name !== undefined ? { name: patch.name.trim() } : {}), ...('targetDate' in patch ? { targetDate: patch.targetDate || undefined } : {}) })
}
/**
 * Record a contribution as a NEW append-only record (own id, goal id, integer paise, local date). Nothing shared is
 * overwritten, so rapid taps and additions from several devices all survive. Returns undefined for a missing/removed goal.
 */
export async function contribute(goalId: string, amountPaise: number, date: string = dateKey()) {
  assertPaise(amountPaise); assertDate(date)
  const goal = await db.finance_savings_goals.get(goalId)
  if (!goal || goal.deletedAt) return undefined
  return createRecord<FinanceSavingsContributionRecord>('finance_savings_contributions', { goalId, amountPaise, date })
}
/** Soft-delete an incorrect contribution (tombstone, syncs). */
export const removeContribution = (id: string) => deleteRecord('finance_savings_contributions', id)
/** Removing a goal hides it; its contribution records are kept (not shown) so nothing is destroyed. */
export const removeSavingsGoal = (id: string) => deleteRecord('finance_savings_goals', id)
