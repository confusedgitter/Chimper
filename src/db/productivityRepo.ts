import { db, type ActiveFocus, type FocusSessionRecord, type GoalRecord, type HabitEntryRecord, type HabitRecord, type TaskRecord } from './schema'
import { emitLocalChange } from './events'
import { userWrite } from './owner'
import { createRecord, deleteRecord, putRecord, updateRecord, type Body } from './records'
import { dateKey } from '../lib/dates'

// ---- Tasks ----
export const addTask = (b: Partial<Body<TaskRecord>> & { title: string }) =>
  createRecord<TaskRecord>('tasks', { priority: 'medium', status: 'pending', context: 'general', ...b })
export const editTask = (id: string, patch: Partial<Body<TaskRecord>>) => updateRecord<TaskRecord>('tasks', id, patch)

/** Complete / reopen. Recurring tasks toggle just the given date; one-off tasks toggle status. */
export async function setTaskDone(t: TaskRecord, done: boolean, date: string) {
  if (t.recurrence) {
    const set = new Set(t.doneDates ?? [])
    if (done) set.add(date); else set.delete(date)
    return updateRecord<TaskRecord>('tasks', t.id, { doneDates: [...set].sort() })
  }
  return updateRecord<TaskRecord>('tasks', t.id, { status: done ? 'completed' : 'pending', completedAt: done ? Date.now() : undefined })
}
/** Deletes a task and its subtasks (soft delete so it syncs). Focus sessions keep their record of the work done. */
export async function removeTask(id: string) {
  const subs = await db.tasks.where('parentId').equals(id).toArray()
  for (const s of subs) if (!s.deletedAt) await deleteRecord('tasks', s.id)
  await deleteRecord('tasks', id)
}

// ---- Habits ----
export const addHabit = (b: Pick<Body<HabitRecord>, 'title' | 'schedule' | 'days'>) =>
  createRecord<HabitRecord>('habits', { ...b, startDate: dateKey() })
export const editHabit = (id: string, patch: Partial<Body<HabitRecord>>) => updateRecord<HabitRecord>('habits', id, patch)
export const archiveHabit = (id: string, archived: boolean) => editHabit(id, { archivedAt: archived ? Date.now() : undefined })
export const removeHabit = async (id: string) => {
  for (const e of await db.habit_entries.where('habitId').equals(id).toArray()) if (!e.deletedAt) await deleteRecord('habit_entries', e.id)
  await deleteRecord('habits', id)
}
export async function setHabitDone(habitId: string, date: string, done: boolean) {
  const id = `${habitId}:${date}`
  if (done) return putRecord<HabitEntryRecord>('habit_entries', id, { habitId, date })
  const cur = await db.habit_entries.get(id)
  if (cur && !cur.deletedAt) return deleteRecord('habit_entries', id)
}

// ---- Goals ----
export const addGoal = (b: Partial<Body<GoalRecord>> & { title: string }) =>
  createRecord<GoalRecord>('goals', { current: 0, milestones: [], status: 'active', ...b })
export const editGoal = (id: string, patch: Partial<Body<GoalRecord>>) => updateRecord<GoalRecord>('goals', id, patch)
export const removeGoal = (id: string) => deleteRecord('goals', id)

// ---- Focus ----
const ACTIVE = 'activeFocus'
export const getActiveFocus = async () => (await db.meta.get(ACTIVE))?.value as ActiveFocus | undefined
/** The timer lives in `meta`; changes are guarded like any other write, so a stale page cannot touch the next account's. */
const onTimer = (fn: (a: ActiveFocus | undefined) => ActiveFocus | undefined) => userWrite([], async () => {
  const next = fn(await getActiveFocus())
  if (next) await db.meta.put({ key: ACTIVE, value: next })
})

export const startFocus = (f: Pick<ActiveFocus, 'kind' | 'subject' | 'note' | 'taskId'>) => onTimer((a) => {
  const now = Date.now()
  return a ? undefined : { ...f, sid: crypto.randomUUID(), startedAt: now, accumulatedMs: 0, resumedAt: now }
})
export const pauseFocus = () => onTimer((a) => (a?.resumedAt ? { ...a, accumulatedMs: a.accumulatedMs + (Date.now() - a.resumedAt), resumedAt: null } : undefined))
export const resumeFocus = () => onTimer((a) => (a && !a.resumedAt ? { ...a, resumedAt: Date.now() } : undefined))
export const discardFocus = () => userWrite([], () => db.meta.delete(ACTIVE))

/** Id of the session a timer becomes. Stable for the life of the timer, so every way of finishing it lands on one record. */
export const focusSessionId = (a: ActiveFocus) => `focus:${a.sid ?? a.startedAt}`

/**
 * What the timer would be saved as at `now` (paused time excluded; under a second is dropped), without touching anything.
 * `prev` is an existing row with the same id (e.g. from a restored backup): its createdAt, rev and version carry on.
 */
export function finalizeFocus(a: ActiveFocus, now: number, prev?: FocusSessionRecord): FocusSessionRecord | undefined {
  const ms = a.accumulatedMs + (a.resumedAt ? now - a.resumedAt : 0)
  if (ms < 1000) return
  return {
    id: focusSessionId(a), createdAt: prev?.createdAt ?? now, updatedAt: now, version: (prev?.version ?? 0) + 1, dirty: 1, rev: prev?.rev,
    kind: a.kind, subject: a.subject, note: a.note, taskId: a.taskId,
    date: dateKey(new Date(a.startedAt)), startedAt: a.startedAt, endedAt: now, durationSec: Math.round(ms / 1000),
  }
}

/**
 * Ends the running timer and saves its session. Must run inside a transaction over meta, focus_sessions and syncQueue.
 * No guard here: only finishFocus uses it, behind userWrite. An account switch does not call it: it backs up
 * `finalizeFocus` and drops the timer in the same transaction that changes owner, so a failed switch leaves the timer alone.
 */
export async function closeFocus(now: number): Promise<ActiveFocus | undefined> {
  const a = await getActiveFocus()
  if (!a) return
  await db.meta.delete(ACTIVE)
  const rec = finalizeFocus(a, now, await db.focus_sessions.get(focusSessionId(a)))
  if (rec) {
    await db.focus_sessions.put(rec)
    await db.syncQueue.where('[table+recordId]').equals(['focus_sessions', rec.id]).delete()
    await db.syncQueue.add({ table: 'focus_sessions', recordId: rec.id, op: 'put', createdAt: now })
  }
  return a
}
export async function finishFocus(opts: { completeTask?: boolean } = {}) {
  const a = await userWrite([db.focus_sessions, db.syncQueue], () => closeFocus(Date.now()))
  if (!a) return
  emitLocalChange()
  if (opts.completeTask && a.taskId) {
    const t = await db.tasks.get(a.taskId)
    if (t && !t.deletedAt) await setTaskDone(t, true, dateKey())
  }
}
export const removeSession = (id: string) => deleteRecord('focus_sessions', id)
