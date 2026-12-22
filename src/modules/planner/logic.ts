import type { Priority, TaskRecord } from '../../db/schema'
import { addDays, dateKey, weekdayOf } from '../../lib/dates'

export type Task = TaskRecord
const live = (t: Task) => !t.deletedAt
export const startOf = (t: Task) => t.dueDate ?? dateKey(new Date(t.createdAt))

/** Does this task have an occurrence on `date`? Recurring tasks repeat from their start date. */
export function occursOn(t: Task, date: string): boolean {
  if (!t.recurrence) return t.dueDate === date
  const s = startOf(t)
  if (date < s) return false
  return t.recurrence === 'daily' || weekdayOf(date) === weekdayOf(s)
}
export const isDoneOn = (t: Task, date: string) => (t.recurrence ? !!t.doneDates?.includes(date) : t.status === 'completed')
/** Only one-off tasks go overdue; a missed recurring occurrence just rolls on. */
export const isOverdue = (t: Task, today: string) => live(t) && !t.recurrence && t.status === 'pending' && !!t.dueDate && t.dueDate < today
export const isUpcoming = (t: Task, today: string) =>
  live(t) && !t.recurrence && t.status === 'pending' && (!t.dueDate || t.dueDate > today)

export const topLevel = (ts: Task[]) => ts.filter((t) => live(t) && !t.parentId)
export const subtasksOf = (ts: Task[], id: string) => ts.filter((t) => live(t) && t.parentId === id)

const PW: Record<Priority, number> = { high: 0, medium: 1, low: 2 }
export type SortKey = 'time' | 'priority' | 'created'
export function sortTasks(ts: Task[], by: SortKey): Task[] {
  const cmp: Record<SortKey, (a: Task, b: Task) => number> = {
    time: (a, b) => (a.dueDate ?? '9').localeCompare(b.dueDate ?? '9') || (a.dueTime ?? '99').localeCompare(b.dueTime ?? '99') || PW[a.priority] - PW[b.priority],
    priority: (a, b) => PW[a.priority] - PW[b.priority] || (a.dueTime ?? '99').localeCompare(b.dueTime ?? '99'),
    created: (a, b) => b.createdAt - a.createdAt,
  }
  return [...ts].sort((a, b) => cmp[by](a, b) || a.title.localeCompare(b.title))
}

export interface DaySummary { total: number; done: number }
/** Top-level tasks occurring on `date` (excluding overdue carry-over). */
export function daySummary(ts: Task[], date: string): DaySummary {
  const day = topLevel(ts).filter((t) => occursOn(t, date))
  return { total: day.length, done: day.filter((t) => isDoneOn(t, date)).length }
}
export const nextDays = (today: string, n: number) => Array.from({ length: n }, (_, i) => addDays(today, i))

/** Planner project filter: 'all', 'none' (unassigned) or a project id. */
export const matchesProject = (t: Task, f: string) => f === 'all' || (f === 'none' ? !t.projectId : t.projectId === f)
