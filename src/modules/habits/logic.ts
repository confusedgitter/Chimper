import type { GoalRecord, HabitRecord } from '../../db/schema'

type Sched = { schedule: HabitRecord['schedule']; days: readonly number[] }
import { addDays, dateKey, daysBetween, weekDays, weekdayOf } from '../../lib/dates'

export const isScheduled = (h: Sched, date: string) =>
  h.schedule === 'daily' || h.days.includes(weekdayOf(date))

export interface Streaks { current: number; best: number }

/**
 * Streaks over SCHEDULED days only, using local calendar dates. Unscheduled days neither extend nor break a streak.
 * Today does not break the current streak while it is still open (not yet done).
 */
export function streaks(h: Sched & Pick<HabitRecord, 'startDate'>, done: ReadonlySet<string>, today: string): Streaks {
  if (h.schedule === 'weekdays' && h.days.length === 0) return { current: 0, best: 0 }
  let best = 0, run = 0
  const first = [...done].reduce((m, d) => (d < m ? d : m), h.startDate)
  for (let d = first, n = daysBetween(first, today); n >= 0; d = addDays(d, 1), n--) {
    if (!isScheduled(h, d)) continue
    if (done.has(d)) best = Math.max(best, ++run)
    else if (d !== today) run = 0
  }
  let current = 0
  let d = today
  if (isScheduled(h, d) && !done.has(d)) d = addDays(d, -1)
  for (let guard = 0; guard < 5000 && d >= first; d = addDays(d, -1), guard++) {
    if (!isScheduled(h, d)) continue
    if (!done.has(d)) break
    current++
  }
  return { current, best: Math.max(best, current) }
}

/** Per-day state for the weekly overview: done / missed (scheduled, past, not done) / open / off (not scheduled). */
export type DayState = 'done' | 'missed' | 'open' | 'off'
export function weekOverview(h: Sched & Pick<HabitRecord, 'startDate'>, done: ReadonlySet<string>, today: string) {
  return weekDays(today).map((date) => {
    const state: DayState = done.has(date) ? 'done' : !isScheduled(h, date) ? 'off' : date < today && date >= h.startDate ? 'missed' : 'open'
    return { date, state }
  })
}
export const todayKey = () => dateKey()

export const goalProgress = (g: GoalRecord) => {
  if (g.target && g.target > 0) return Math.min(1, g.current / g.target)
  return g.milestones.length ? g.milestones.filter((m) => m.done).length / g.milestones.length : g.status === 'completed' ? 1 : 0
}

