import { db, type ActiveFocus, type FocusSessionRecord, type GoalRecord, type HabitEntryRecord, type HabitRecord, type TaskRecord } from './schema'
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
const setActive = (a: ActiveFocus | undefined) => (a ? db.meta.put({ key: ACTIVE, value: a }) : db.meta.delete(ACTIVE))

export async function startFocus(f: Pick<ActiveFocus, 'kind' | 'subject' | 'note' | 'taskId'>) {
  if (await getActiveFocus()) return
  const now = Date.now()
  await setActive({ ...f, startedAt: now, accumulatedMs: 0, resumedAt: now })
}
export async function pauseFocus() {
  const a = await getActiveFocus()
  if (a?.resumedAt) await setActive({ ...a, accumulatedMs: a.accumulatedMs + (Date.now() - a.resumedAt), resumedAt: null })
}
export async function resumeFocus() {
  const a = await getActiveFocus()
  if (a && !a.resumedAt) await setActive({ ...a, resumedAt: Date.now() })
}
export const discardFocus = () => setActive(undefined)
/** Saves the session (if at least a second was focused) and clears the timer. */
export async function finishFocus(opts: { completeTask?: boolean } = {}) {
  const a = await getActiveFocus()
  if (!a) return
  const now = Date.now()
  const ms = a.accumulatedMs + (a.resumedAt ? now - a.resumedAt : 0)
  await setActive(undefined)
  if (ms < 1000) return
  await createRecord<FocusSessionRecord>('focus_sessions', {
    kind: a.kind, subject: a.subject, note: a.note, taskId: a.taskId,
    date: dateKey(new Date(a.startedAt)), startedAt: a.startedAt, endedAt: now, durationSec: Math.round(ms / 1000),
  })
  if (opts.completeTask && a.taskId) {
    const t = await db.tasks.get(a.taskId)
    if (t && !t.deletedAt) await setTaskDone(t, true, dateKey())
  }
}
export const removeSession = (id: string) => deleteRecord('focus_sessions', id)
