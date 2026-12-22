import type { FinanceBudgetRecord, FinanceSavingsContributionRecord, FinanceSavingsGoalRecord, FinanceTransactionRecord, FinanceType } from '../../db/schema'
import { daysBetween } from '../../lib/dates'

// ---- Months (YYYY-MM). Dates are local YYYY-MM-DD strings, so a month is just a string prefix: no time zones involved. ----
export const monthOf = (date: string) => date.slice(0, 7)
export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number)
  const i = y * 12 + (m - 1) + delta
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`
}
export const monthLabel = (month: string) => {
  const [y, m] = month.split('-').map(Number)
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
}

// ---- Transactions ----
export interface TxFilter { month?: string; type?: FinanceType | 'all'; categoryId?: string | 'all' }
export function filterTransactions(txs: FinanceTransactionRecord[], f: TxFilter = {}): FinanceTransactionRecord[] {
  return txs
    .filter((t) => !t.deletedAt && (!f.month || monthOf(t.date) === f.month) && (!f.type || f.type === 'all' || t.type === f.type) && (!f.categoryId || f.categoryId === 'all' || t.categoryId === f.categoryId))
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt)
}

export interface Totals { income: number; expense: number; net: number; count: number }
export function totals(txs: FinanceTransactionRecord[]): Totals {
  let income = 0, expense = 0, count = 0
  for (const t of txs) {
    if (t.deletedAt) continue
    count++
    if (t.type === 'income') income += t.amountPaise; else expense += t.amountPaise
  }
  return { income, expense, net: income - expense, count }
}
export const monthTotals = (txs: FinanceTransactionRecord[], month: string) => totals(filterTransactions(txs, { month }))

/** Expense-only spend per category for a month. Income never counts towards spending. */
export function spentByCategory(txs: FinanceTransactionRecord[], month: string): Record<string, number> {
  const out: Record<string, number> = {}
  for (const t of filterTransactions(txs, { month, type: 'expense' })) out[t.categoryId] = (out[t.categoryId] ?? 0) + t.amountPaise
  return out
}

// ---- Budgets ----
export const budgetId = (month: string, categoryId?: string) => `${month}:${categoryId ?? 'overall'}`

/** A budget is flagged "near limit" once spending reaches 85% of it (and until it is exceeded). */
export const NEAR_LIMIT_PERCENT = 85

export interface BudgetStatus { budget: FinanceBudgetRecord; spent: number; limit: number; remaining: number; over: number; ratio: number; exceeded: boolean; nearLimit: boolean }
/** `remaining` is negative when exceeded; `over` is the overspend (0 otherwise). `ratio` is uncapped. */
export function budgetStatus(budget: FinanceBudgetRecord, spent: number): BudgetStatus {
  const limit = budget.amountPaise
  return { budget, spent, limit, remaining: limit - spent, over: Math.max(0, spent - limit), ratio: limit > 0 ? spent / limit : 0, exceeded: spent > limit, nearLimit: spent <= limit && spent * 100 >= limit * NEAR_LIMIT_PERCENT }
}
export interface MonthBudgets { overall?: BudgetStatus; categories: BudgetStatus[] }
export function monthBudgets(budgets: FinanceBudgetRecord[], txs: FinanceTransactionRecord[], month: string): MonthBudgets {
  const live = budgets.filter((b) => !b.deletedAt && b.month === month)
  const spent = spentByCategory(txs, month)
  const total = Object.values(spent).reduce((n, v) => n + v, 0)
  const ob = live.find((b) => !b.categoryId)
  return {
    overall: ob && budgetStatus(ob, total),
    categories: live.filter((b) => b.categoryId).map((b) => budgetStatus(b, spent[b.categoryId!] ?? 0)).sort((a, b) => b.ratio - a.ratio),
  }
}

// ---- Savings goals ----
export const contributionsOf = (cs: FinanceSavingsContributionRecord[], goalId: string) =>
  cs.filter((c) => !c.deletedAt && c.goalId === goalId).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt)
/** A goal row synced from a pre-v6 device may still carry the old mutable `savedPaise`; treat it as the opening amount. */
export const openingOf = (g: FinanceSavingsGoalRecord) => g.openingPaise ?? (g as { savedPaise?: number }).savedPaise ?? 0
/** Saved total = opening amount + every live (non-deleted) contribution record. */
export const savedPaise = (g: FinanceSavingsGoalRecord, cs: FinanceSavingsContributionRecord[]) =>
  openingOf(g) + cs.reduce((n, c) => (!c.deletedAt && c.goalId === g.id ? n + c.amountPaise : n), 0)

export interface GoalProgress { saved: number; ratio: number; remaining: number; complete: boolean; daysLeft?: number }
export function goalProgress(g: FinanceSavingsGoalRecord, cs: FinanceSavingsContributionRecord[], today?: string): GoalProgress {
  const saved = savedPaise(g, cs)
  const complete = saved >= g.targetPaise
  return {
    saved,
    ratio: g.targetPaise > 0 ? Math.min(1, saved / g.targetPaise) : 0,
    remaining: Math.max(0, g.targetPaise - saved),
    complete,
    daysLeft: g.targetDate && today && !complete ? daysBetween(today, g.targetDate) : undefined,
  }
}
/** Open goals first (soonest target date first), completed last. */
export const sortGoals = (gs: FinanceSavingsGoalRecord[], cs: FinanceSavingsContributionRecord[]) =>
  gs.filter((g) => !g.deletedAt).sort((a, b) => Number(goalProgress(a, cs).complete) - Number(goalProgress(b, cs).complete) || (a.targetDate ?? '9').localeCompare(b.targetDate ?? '9') || a.createdAt - b.createdAt)
