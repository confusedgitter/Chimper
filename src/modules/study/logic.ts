import type { ActiveFocus, FocusSessionRecord } from '../../db/schema'
import { weekDays } from '../../lib/dates'

export const elapsedMs = (a: ActiveFocus, now: number) => a.accumulatedMs + (a.resumedAt ? Math.max(0, now - a.resumedAt) : 0)
export const totalSec = (ss: FocusSessionRecord[], date: string) => ss.filter((s) => !s.deletedAt && s.date === date).reduce((n, s) => n + s.durationSec, 0)
export const weekTotals = (ss: FocusSessionRecord[], today: string) => weekDays(today).map((date) => ({ date, sec: totalSec(ss, date) }))
export const taskSec = (ss: FocusSessionRecord[], taskId: string) => ss.filter((s) => !s.deletedAt && s.taskId === taskId).reduce((n, s) => n + s.durationSec, 0)
