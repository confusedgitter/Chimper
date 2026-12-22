import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/schema'
import { getActiveFocus } from '../db/productivityRepo'

/** Live (reactive) reads of module data, excluding soft-deleted records. UI reads through these hooks. */
const alive = <T extends { deletedAt?: number }>(rows: T[]) => rows.filter((r) => !r.deletedAt)
const EMPTY: never[] = []
export const useTasks = () => useLiveQuery(async () => alive(await db.tasks.toArray()), [], EMPTY)
export const useHabits = () => useLiveQuery(async () => alive(await db.habits.toArray()), [], EMPTY)
export const useHabitEntries = () => useLiveQuery(async () => alive(await db.habit_entries.toArray()), [], EMPTY)
export const useGoals = () => useLiveQuery(async () => alive(await db.goals.toArray()), [], EMPTY)
export const useSessions = () => useLiveQuery(async () => alive(await db.focus_sessions.orderBy('date').toArray()), [], EMPTY)
export const useActiveFocus = () => useLiveQuery(getActiveFocus, [])
export const useProjects = () => useLiveQuery(async () => alive(await db.projects.toArray()), [], EMPTY)
export const useMilestones = () => useLiveQuery(async () => alive(await db.project_milestones.toArray()), [], EMPTY)
export const useFinanceTransactions = () => useLiveQuery(async () => alive(await db.finance_transactions.toArray()), [], EMPTY)
export const useFinanceBudgets = () => useLiveQuery(async () => alive(await db.finance_budgets.toArray()), [], EMPTY)
export const useSavingsContributions = () => useLiveQuery(async () => alive(await db.finance_savings_contributions.toArray()), [], EMPTY)
export const useSavingsGoals = () => useLiveQuery(async () => alive(await db.finance_savings_goals.toArray()), [], EMPTY)
