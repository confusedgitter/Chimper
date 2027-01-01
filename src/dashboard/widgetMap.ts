import { LifeWidget } from '../modules/life/LifeWidget'
import { createElement, type ReactNode } from 'react'
import { ActiveProjects, BudgetWidget, SpendingWidget, DailySummary, FocusWidget, GoalsWidget, HabitsToday, NextMilestones, TodayTasks, Upcoming, WeekFocus } from './widgets'

/** Widget key (`moduleId:widgetId`) to its live component. Keys without an entry render the placeholder. */
const WIDGETS: Record<string, () => ReactNode> = {
  'fitness:water': () => createElement(LifeWidget, { id: 'fitness', kind: 'water' }),
  'fitness:workout': () => createElement(LifeWidget, { id: 'fitness', kind: 'workout' }),
  'sleep:lastNight': () => createElement(LifeWidget, { id: 'sleep', kind: 'lastNight' }),
  'sleep:trend': () => createElement(LifeWidget, { id: 'sleep', kind: 'trend' }),
  'supplements:stack': () => createElement(LifeWidget, { id: 'supplements', kind: 'stack' }),
  'supplements:routine': () => createElement(LifeWidget, { id: 'supplements', kind: 'routine' }),
  'journal:mood': () => createElement(LifeWidget, { id: 'journal', kind: 'mood' }),
  'journal:prompt': () => createElement(LifeWidget, { id: 'journal', kind: 'prompt' }),
  'reading:current': () => createElement(LifeWidget, { id: 'reading', kind: 'current' }),
  'reading:goal': () => createElement(LifeWidget, { id: 'reading', kind: 'goal' }),
  'travel:next': () => createElement(LifeWidget, { id: 'travel', kind: 'next' }),
  'travel:packing': () => createElement(LifeWidget, { id: 'travel', kind: 'packing' }),
  'planner:today': TodayTasks, 'planner:upcoming': Upcoming, 'planner:summary': DailySummary,
  'habits:streaks': HabitsToday, 'habits:goals': GoalsWidget, 'study:focus': FocusWidget, 'study:week': WeekFocus,
  'projects:active': ActiveProjects, 'projects:deadlines': NextMilestones,
  'finance:spending': SpendingWidget, 'finance:budget': BudgetWidget,
}
export const hasWidget = (key: string) => key in WIDGETS
export const widgetBody = (key: string) => createElement(WIDGETS[key])
