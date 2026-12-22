import type { Priority, ProjectMilestoneRecord, ProjectRecord, ProjectStatus, TaskRecord } from '../../db/schema'
import { daysBetween } from '../../lib/dates'

export const STATUS_LABEL: Record<ProjectStatus, string> = { planning: 'Planning', active: 'Active', on_hold: 'On hold', completed: 'Completed', archived: 'Archived' }
export const STATUSES: ProjectStatus[] = ['planning', 'active', 'on_hold', 'completed', 'archived']
export const PRIORITY_LABEL: Record<Priority, string> = { low: 'Low', medium: 'Medium', high: 'High' }

export type ProjectView = 'active' | 'all' | 'closed'
/** Active = planning/active/on hold. Closed = completed/archived. */
export const isOpen = (p: ProjectRecord) => p.status !== 'completed' && p.status !== 'archived'
export function filterProjects(ps: ProjectRecord[], view: ProjectView): ProjectRecord[] {
  const live = ps.filter((p) => !p.deletedAt)
  if (view === 'active') return live.filter(isOpen)
  if (view === 'closed') return live.filter((p) => !isOpen(p))
  return live
}

const PW: Record<Priority, number> = { high: 0, medium: 1, low: 2 }
export const sortProjects = (ps: ProjectRecord[]) =>
  [...ps].sort((a, b) => PW[a.priority] - PW[b.priority] || (a.targetDate ?? '9').localeCompare(b.targetDate ?? '9') || a.name.localeCompare(b.name))

export const milestonesOf = (ms: ProjectMilestoneRecord[], projectId: string) =>
  ms.filter((m) => !m.deletedAt && m.projectId === projectId).sort((a, b) => Number(a.done) - Number(b.done) || (a.targetDate ?? '9').localeCompare(b.targetDate ?? '9') || a.createdAt - b.createdAt)

export interface MilestoneStats { done: number; total: number; overdue: number; ratio: number }
export function milestoneStats(ms: ProjectMilestoneRecord[], today: string): MilestoneStats {
  const l = ms.filter((m) => !m.deletedAt)
  const done = l.filter((m) => m.done).length
  return { done, total: l.length, overdue: l.filter((m) => isMilestoneOverdue(m, today)).length, ratio: l.length ? done / l.length : 0 }
}
export const isMilestoneOverdue = (m: Pick<ProjectMilestoneRecord, 'done' | 'targetDate' | 'deletedAt'>, today: string) => !m.deletedAt && !m.done && !!m.targetDate && m.targetDate < today

export interface TaskStats { done: number; total: number }
/** Linked one-off top-level tasks. Recurring tasks have no single completion state, so they are not counted. Subtasks roll up into their parent. */
export function projectTaskStats(tasks: TaskRecord[], projectId: string): TaskStats {
  const l = tasks.filter((t) => !t.deletedAt && !t.parentId && !t.recurrence && t.projectId === projectId)
  return { done: l.filter((t) => t.status === 'completed').length, total: l.length }
}
/** Progress is milestone-based when the project has milestones, otherwise linked-task based. */
export function projectProgress(ms: MilestoneStats, ts: TaskStats): number {
  if (ms.total) return ms.ratio
  return ts.total ? ts.done / ts.total : 0
}
export const projectDeadline = (p: ProjectRecord, today: string) => {
  if (!p.targetDate || !isOpen(p)) return { overdue: false, days: undefined as number | undefined }
  const days = daysBetween(today, p.targetDate)
  return { overdue: days < 0, days }
}

export interface NextMilestone { milestone: ProjectMilestoneRecord; project: ProjectRecord }
/** Open milestones of open projects, soonest first (overdue first). Undated milestones are listed last. */
export function nextMilestones(ps: ProjectRecord[], ms: ProjectMilestoneRecord[], limit = 6): NextMilestone[] {
  const open = new Map(ps.filter((p) => !p.deletedAt && isOpen(p)).map((p) => [p.id, p]))
  return ms.filter((m) => !m.deletedAt && !m.done && open.has(m.projectId))
    .map((m) => ({ milestone: m, project: open.get(m.projectId)! }))
    .sort((a, b) => (a.milestone.targetDate ?? '9').localeCompare(b.milestone.targetDate ?? '9') || a.milestone.createdAt - b.milestone.createdAt)
    .slice(0, limit)
}
