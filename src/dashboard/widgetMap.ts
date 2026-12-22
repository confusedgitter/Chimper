import { createElement, type ReactNode } from 'react'
import { ActiveProjects, DailySummary, FocusWidget, GoalsWidget, HabitsToday, NextMilestones, TodayTasks, Upcoming, WeekFocus } from './widgets'

/** Widget key (`moduleId:widgetId`) to its live component. Keys without an entry render the placeholder. */
const WIDGETS: Record<string, () => ReactNode> = {
  'planner:today': TodayTasks, 'planner:upcoming': Upcoming, 'planner:summary': DailySummary,
  'habits:streaks': HabitsToday, 'habits:goals': GoalsWidget, 'study:focus': FocusWidget, 'study:week': WeekFocus,
  'projects:active': ActiveProjects, 'projects:deadlines': NextMilestones,
}
export const hasWidget = (key: string) => key in WIDGETS
export const widgetBody = (key: string) => createElement(WIDGETS[key])
