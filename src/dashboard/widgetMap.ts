import { createElement, type ReactNode } from 'react'
import { DailySummary, FocusWidget, GoalsWidget, HabitsToday, TodayTasks, Upcoming, WeekFocus } from './widgets'

/** Widget key (`moduleId:widgetId`) to its live component. Keys without an entry render the placeholder. */
const WIDGETS: Record<string, () => ReactNode> = {
  'planner:today': TodayTasks, 'planner:upcoming': Upcoming, 'planner:summary': DailySummary,
  'habits:streaks': HabitsToday, 'habits:goals': GoalsWidget, 'study:focus': FocusWidget, 'study:week': WeekFocus,
}
export const hasWidget = (key: string) => key in WIDGETS
export const widgetBody = (key: string) => createElement(WIDGETS[key])
