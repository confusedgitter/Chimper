import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../db/schema'
import { addDays, dateKey, parseKey, weekDays, weekStart } from '../lib/dates'
import { streaks } from './habits/logic'
import { isOverdue, occursOn, isDoneOn } from './planner/logic'
import { elapsedMs } from './study/logic'
import { addHabit, editHabit, addTask, finishFocus, getActiveFocus, pauseFocus, removeTask, resumeFocus, setHabitDone, setTaskDone, startFocus } from '../db/productivityRepo'
import { SYNCED_TABLES } from '../sync/engine'

describe('local dates', () => {
  it('uses local calendar fields, not UTC', () => {
    expect(dateKey(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05')
    expect(dateKey(new Date(2026, 0, 5, 0, 1))).toBe('2026-01-05')
  })
  it('adds days across month/year/DST boundaries and finds Monday-based weeks', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2026-03-08', 1)).toBe('2026-03-09')
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
    expect(weekStart('2026-12-22')).toBe('2026-12-21') // Tuesday -> Monday
    expect(weekStart('2026-12-20')).toBe('2026-12-14') // Sunday belongs to the previous Mon-based week
    expect(weekDays('2026-12-22')).toHaveLength(7)
    expect(parseKey('2026-12-22').getDate()).toBe(22)
  })
})

describe('habit streaks', () => {
  const daily = { schedule: 'daily', days: [], startDate: '2026-12-01' } as const
  const set = (...d: string[]) => new Set(d)
  it('counts consecutive days and keeps an open today from breaking the streak', () => {
    expect(streaks(daily, set('2026-12-20', '2026-12-21'), '2026-12-22')).toEqual({ current: 2, best: 2 })
    expect(streaks(daily, set('2026-12-20', '2026-12-21', '2026-12-22'), '2026-12-22').current).toBe(3)
  })
  it('breaks on a missed scheduled day but remembers the best streak', () => {
    const s = streaks(daily, set('2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08', '2026-12-21'), '2026-12-22')
    expect(s).toEqual({ current: 1, best: 4 })
  })
  it('ignores unscheduled days (Mon/Wed/Fri habit)', () => {
    const h = { schedule: 'weekdays', days: [1, 3, 5], startDate: '2026-12-01' } as const
    // 2026-12-18 Fri, 12-16 Wed, 12-14 Mon done; weekend and Tue/Thu skipped
    expect(streaks(h, set('2026-12-14', '2026-12-16', '2026-12-18'), '2026-12-20').current).toBe(3)
    expect(streaks(h, set('2026-12-14', '2026-12-18'), '2026-12-20').current).toBe(1)
  })
})

describe('recurring tasks', () => {
  it('daily and weekly occurrences, per-date completion, one-off overdue', () => {
    const base = { id: 'a', createdAt: 0, updatedAt: 0, version: 1, dirty: 0 as const, title: 't', priority: 'low' as const, status: 'pending' as const, context: 'general' as const }
    const daily = { ...base, dueDate: '2026-12-20', recurrence: 'daily' as const, doneDates: ['2026-12-21'] }
    expect(occursOn(daily, '2026-12-19')).toBe(false)
    expect(occursOn(daily, '2026-12-22')).toBe(true)
    expect(isDoneOn(daily, '2026-12-21')).toBe(true); expect(isDoneOn(daily, '2026-12-22')).toBe(false)
    const weekly = { ...base, dueDate: '2026-12-20', recurrence: 'weekly' as const } // Sunday
    expect(occursOn(weekly, '2026-12-27')).toBe(true); expect(occursOn(weekly, '2026-12-28')).toBe(false)
    expect(isOverdue({ ...base, dueDate: '2026-12-21' }, '2026-12-22')).toBe(true)
    expect(isOverdue(daily, '2026-12-22')).toBe(false)
  })
})

describe('focus timer maths', () => {
  it('excludes paused time', () => {
    expect(elapsedMs({ kind: 'study', startedAt: 0, accumulatedMs: 60_000, resumedAt: null }, 999_999)).toBe(60_000)
    expect(elapsedMs({ kind: 'study', startedAt: 0, accumulatedMs: 60_000, resumedAt: 100_000 }, 130_000)).toBe(90_000)
  })
})

describe('persistence and sync registration', () => {
  beforeEach(async () => { await db.delete(); await db.open() })
  it('registers new tables for sync', () => {
    for (const t of ['tasks', 'habits', 'habit_entries', 'goals', 'focus_sessions']) expect(SYNCED_TABLES).toContain(t)
  })
  it('task writes are dirty, queued once, soft-deleted with subtasks', async () => {
    const t = (await addTask({ title: 'Read' }))!
    const sub = (await addTask({ title: 'Ch1', parentId: t.id }))!
    await setTaskDone(t, true, dateKey()); await setTaskDone({ ...t, status: 'completed' }, false, dateKey())
    expect((await db.tasks.get(t.id))!.dirty).toBe(1)
    expect(await db.syncQueue.where('[table+recordId]').equals(['tasks', t.id]).count()).toBe(1)
    await removeTask(t.id)
    expect((await db.tasks.get(t.id))!.deletedAt).toBeTruthy(); expect((await db.tasks.get(sub.id))!.deletedAt).toBeTruthy()
  })
  it('habit check-in is idempotent per date and undoable', async () => {
    const h = (await addHabit({ title: 'Walk', schedule: 'daily', days: [] }))!
    await setHabitDone(h.id, '2026-12-22', true); await setHabitDone(h.id, '2026-12-22', true)
    expect((await db.habit_entries.toArray()).filter((e) => !e.deletedAt)).toHaveLength(1)
    await setHabitDone(h.id, '2026-12-22', false)
    expect((await db.habit_entries.toArray()).filter((e) => !e.deletedAt)).toHaveLength(0)
    await setHabitDone(h.id, '2026-12-22', true)
    expect((await db.habit_entries.get(`${h.id}:2026-12-22`))!.deletedAt).toBeUndefined()
  })
  it('focus session: start, pause, resume, finish saves a linked session and completes the task', async () => {
    const t = (await addTask({ title: 'Essay', context: 'study' }))!
    await startFocus({ kind: 'study', taskId: t.id })
    await new Promise((r) => setTimeout(r, 1100))
    await pauseFocus(); await resumeFocus()
    expect((await getActiveFocus())!.resumedAt).not.toBeNull()
    await finishFocus({ completeTask: true })
    expect(await getActiveFocus()).toBeUndefined()
    const [s] = await db.focus_sessions.toArray()
    expect(s.taskId).toBe(t.id); expect(s.durationSec).toBeGreaterThanOrEqual(1); expect(s.date).toBe(dateKey())
    expect((await db.tasks.get(t.id))!.status).toBe('completed')
  })
})

describe('editing a habit schedule', () => {
  it('keeps entries, start date and streak history', async () => {
    const id = (await addHabit({ title: 'Read', schedule: 'weekdays', days: [1, 2] })) as unknown as string | { id: string }
    const hid = typeof id === 'string' ? id : id.id
    const before = await db.habits.get(hid)
    await setHabitDone(hid, '2026-12-21', true)
    await setHabitDone(hid, '2026-12-22', true)
    await editHabit(hid, { days: [1, 2, 3] })
    const after = await db.habits.get(hid)
    expect(after?.days).toEqual([1, 2, 3])
    expect(after?.startDate).toBe(before?.startDate)
    expect(await db.habits.filter((h) => h.title === 'Read' && !h.deletedAt).count()).toBe(1)
    expect((await db.habit_entries.where('habitId').equals(hid).toArray()).filter((e) => !e.deletedAt)).toHaveLength(2)
  })
})
