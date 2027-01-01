import type { Entry } from '../modules/life/model'
import Dexie, { type EntityTable } from 'dexie'

/** Fields every synced record carries. Added now so sync (batch 2) needs no data migration. */
export interface SyncFields {
  id: string // client-generated UUID, or a fixed key for singleton records
  userId?: string
  createdAt: number
  updatedAt: number
  deletedAt?: number // soft delete
  version: number
  dirty: 0 | 1 // 1 = has local changes not yet pushed
  rev?: number // last server revision seen (used for conflict detection)
}

export interface SettingsRecord extends SyncFields { value: unknown }
export interface SyncOp {
  seq?: number; table: string; recordId: string; op: 'put' | 'delete'; createdAt: number
  /** Set together by the sync engine when the op is held back: it stays queued but no longer stops the others, and a later
   * edit of the record replaces the op. Not indexed, so no schema version. */
  failedAt?: number; error?: string
}
/** A local version that lost a conflict, kept so the user can restore it. */
export interface ConflictRecord { id?: number; table: string; recordId: string; data: Record<string, unknown>; updatedAt: number; deletedAt?: number; at: number }
export type TaskContext = 'general' | 'study' | 'work' | 'personal'
export type Priority = 'low' | 'medium' | 'high'
export interface TaskRecord extends SyncFields {
  title: string
  description?: string
  dueDate?: string // local YYYY-MM-DD
  dueTime?: string // local HH:MM
  priority: Priority
  status: 'pending' | 'completed'
  completedAt?: number
  context: TaskContext
  recurrence?: 'daily' | 'weekly' // recurring tasks are ONE record; completion is per date in doneDates
  doneDates?: string[]
  parentId?: string // subtask of another task
  projectId?: string // optional link to a project (Projects & Milestones); the planner stays the single source of tasks
}
export interface HabitRecord extends SyncFields {
  title: string
  schedule: 'daily' | 'weekdays'
  days: number[] // 0=Sun..6=Sat, used when schedule === 'weekdays'
  startDate: string // local YYYY-MM-DD; streaks are not counted before this
  archivedAt?: number
}
/** One per habit per local date. Deterministic id `${habitId}:${date}`; unchecking soft-deletes it. */
export interface HabitEntryRecord extends SyncFields { habitId: string; date: string }
export interface Milestone { id: string; title: string; done: boolean }
export interface GoalRecord extends SyncFields {
  title: string
  description?: string
  deadline?: string // local YYYY-MM-DD
  target?: number
  unit?: string
  current: number
  milestones: Milestone[]
  status: 'active' | 'completed' | 'archived'
}
export type FocusKind = 'study' | 'work' | 'personal'
export interface FocusSessionRecord extends SyncFields {
  kind: FocusKind
  subject?: string
  note?: string
  taskId?: string // planner task this session worked on
  date: string // local date the session started
  startedAt: number
  endedAt: number
  durationSec: number // actual focused time (excludes pauses)
}
/** Local-only running timer (stored in `meta`, not synced). */
/** `sid` names the session this timer will become, so finalizing it twice (a retried account switch, a restored backup) is the same record, never two. Absent on timers started before it existed. */
export interface ActiveFocus { sid?: string; kind: FocusKind; subject?: string; note?: string; taskId?: string; startedAt: number; accumulatedMs: number; resumedAt: number | null }

export type ProjectStatus = 'planning' | 'active' | 'on_hold' | 'completed' | 'archived'
export interface ProjectRecord extends SyncFields {
  name: string
  description?: string
  startDate?: string // local YYYY-MM-DD
  targetDate?: string // local YYYY-MM-DD
  status: ProjectStatus
  priority: Priority
  statusBeforeArchive?: Exclude<ProjectStatus, 'archived'> // restored by "Restore"
}
export interface ProjectMilestoneRecord extends SyncFields {
  projectId: string
  title: string
  description?: string
  targetDate?: string // local YYYY-MM-DD
  done: boolean
  completedAt?: number
}

export type FinanceType = 'income' | 'expense'
/** All money is stored as integer paise (INR). Convert at the input/display boundary only (`modules/finance/money.ts`). */
export interface FinanceTransactionRecord extends SyncFields {
  type: FinanceType
  amountPaise: number // integer > 0
  date: string // local YYYY-MM-DD
  categoryId: string // built-in category id (`modules/finance/categories.ts`), valid for `type`
  note?: string
}
/** One per (month, category) with a deterministic id `${month}:${categoryId | 'overall'}`, so edits never duplicate. */
export interface FinanceBudgetRecord extends SyncFields {
  month: string // YYYY-MM
  categoryId?: string // undefined = overall monthly spending budget
  amountPaise: number // integer > 0
}
export interface FinanceSavingsGoalRecord extends SyncFields {
  name: string
  targetPaise: number // integer > 0
  openingPaise: number // integer >= 0: amount already saved when the goal was created/edited. Saved total = openingPaise + live contributions
  targetDate?: string // local YYYY-MM-DD
}
/** Append-only: one record per contribution (never a shared running total), so concurrent additions on different devices all survive sync. */
export interface FinanceSavingsContributionRecord extends SyncFields {
  goalId: string
  amountPaise: number // integer > 0
  date: string // local YYYY-MM-DD
}

export interface MetaRecord { key: string; value: unknown }

class ChimperDB extends Dexie {
  settings!: EntityTable<SettingsRecord, 'id'>
  syncQueue!: EntityTable<SyncOp, 'seq'>
  meta!: EntityTable<MetaRecord, 'key'>
  conflicts!: EntityTable<ConflictRecord, 'id'>
  life_entries!: EntityTable<Entry & SyncFields, 'id'>
  tasks!: EntityTable<TaskRecord, 'id'>
  habits!: EntityTable<HabitRecord, 'id'>
  habit_entries!: EntityTable<HabitEntryRecord, 'id'>
  goals!: EntityTable<GoalRecord, 'id'>
  focus_sessions!: EntityTable<FocusSessionRecord, 'id'>
  projects!: EntityTable<ProjectRecord, 'id'>
  project_milestones!: EntityTable<ProjectMilestoneRecord, 'id'>
  finance_transactions!: EntityTable<FinanceTransactionRecord, 'id'>
  finance_budgets!: EntityTable<FinanceBudgetRecord, 'id'>
  finance_savings_goals!: EntityTable<FinanceSavingsGoalRecord, 'id'>
  finance_savings_contributions!: EntityTable<FinanceSavingsContributionRecord, 'id'>

  constructor() {
    super('chimper')
    // Add future module tables in new version() blocks; never edit a shipped version.
    this.version(1).stores({
      settings: 'id, updatedAt, dirty',
      syncQueue: '++seq, [table+recordId], createdAt',
      meta: 'key',
    })
    this.version(2).stores({ conflicts: '++id, [table+recordId], at' })
    this.version(3).stores({
      tasks: 'id, dueDate, status, parentId, updatedAt, dirty',
      habits: 'id, updatedAt, dirty',
      habit_entries: 'id, habitId, date, updatedAt, dirty',
      goals: 'id, status, updatedAt, dirty',
      focus_sessions: 'id, date, taskId, updatedAt, dirty',
    })
    // v4 (batch 4): projects + milestones; `tasks` gains a projectId index (existing rows are untouched).
    this.version(4).stores({
      tasks: 'id, dueDate, status, parentId, projectId, updatedAt, dirty',
      projects: 'id, status, updatedAt, dirty',
      project_milestones: 'id, projectId, targetDate, updatedAt, dirty',
    })
    // v5 (batch 5): personal finance. New tables only; existing tables are untouched.
    this.version(5).stores({
      finance_transactions: 'id, date, type, categoryId, updatedAt, dirty',
      finance_budgets: 'id, month, updatedAt, dirty',
      finance_savings_goals: 'id, updatedAt, dirty',
    })
    // v6 (batch 5): append-only savings contributions. v5 goals stored a mutable `savedPaise` total; it becomes the
    // goal's `openingPaise` (copied once, field removed, so nothing is lost or counted twice) and the goal is re-queued
    // for sync so other devices get the new shape. No rows are deleted or cleared.
    this.version(6).stores({
      finance_savings_contributions: 'id, goalId, date, updatedAt, dirty',
    }).upgrade(async (tx) => {
      const now = Date.now()
      const goals = tx.table('finance_savings_goals'), queue = tx.table('syncQueue')
      await goals.toCollection().modify((g: Record<string, unknown>) => {
        if (g.openingPaise === undefined) {
          const legacy = g.savedPaise
          g.openingPaise = typeof legacy === 'number' && Number.isSafeInteger(legacy) && legacy >= 0 ? legacy : 0
        }
        delete g.savedPaise
        g.version = ((g.version as number | undefined) ?? 0) + 1
        g.updatedAt = now
        g.dirty = 1
      })
      for (const id of await goals.toCollection().primaryKeys()) {
        await queue.where('[table+recordId]').equals(['finance_savings_goals', id]).delete()
        await queue.add({ table: 'finance_savings_goals', recordId: id, op: 'put', createdAt: now })
      }
    })
    // Older clients can advance past unknown tables. Replay once on upgrade.
    this.version(7).stores({ life_entries: 'id, module, date, updatedAt, dirty' }).upgrade(async tx => {
      await tx.table('meta').delete('cursor')
    })
  }
}

export const db = new ChimperDB()
