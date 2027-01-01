import {
  Moon, CalendarCheck, Flame, Dumbbell, Pill, Wallet, BookHeart, Timer, FolderKanban, BookOpen, Plane,
  type LucideIcon,
} from 'lucide-react'

export type ModuleId =
  | 'planner' | 'habits' | 'fitness' | 'sleep' | 'supplements' | 'finance'
  | 'journal' | 'study' | 'projects' | 'reading' | 'travel'

export interface FeatureDef { id: string; label: string; defaultOn?: boolean }
/**
 * Desktop size on a 12-column grid. Widget keys are namespaced `${moduleId}:${id}` and must stay stable.
 * `minH` is the fewest grid rows that show the widget's fixed content without scrolling (default 2). Saved layouts are lifted to it.
 */
export interface WidgetDef { id: string; title: string; w: number; h: number; minH?: number; defaultOn?: boolean }
export interface ModuleDef {
  id: ModuleId
  name: string
  tagline: string
  icon: LucideIcon
  /** True once the module has real screens. Unfinished modules are listed as "coming soon", off by default and kept out of navigation and the dashboard. */
  ready: boolean
  features: FeatureDef[]
  widgets: WidgetDef[]
}

const f = (id: string, label: string, defaultOn = true): FeatureDef => ({ id, label, defaultOn })
const w = (id: string, title: string, w: number, h: number, minH?: number): WidgetDef => ({ id, title, w, h, ...(minH ? { minH } : {}) })

export const MODULES: readonly ModuleDef[] = [
  {
    id: 'planner', name: 'Daily Planner', tagline: 'Tasks, calendar and time blocking', icon: CalendarCheck, ready: true,
    features: [f('subtasks', 'Subtasks'), f('priorities', 'Priorities'), f('deadlines', 'Deadlines'), f('recurring', 'Recurring tasks'), f('calendar', 'Calendar'), f('timeBlocking', 'Time blocking', false)],
    widgets: [w('today', "Today's tasks", 6, 4), w('upcoming', 'Upcoming deadlines', 3, 3), w('summary', 'Daily summary', 3, 3, 3)],
  },
  {
    id: 'habits', name: 'Habits & Goals', tagline: 'Streaks, goals and milestones', icon: Flame, ready: true,
    features: [f('streaks', 'Streaks'), f('history', 'Completion history'), f('goals', 'Goals'), f('milestones', 'Milestones')],
    widgets: [w('streaks', 'Habits today', 3, 3), w('goals', 'Goal progress', 3, 3)],
  },
  {
    id: 'fitness', name: 'Fitness & Health', tagline: 'Workouts, body and hydration', icon: Dumbbell, ready: true,
    features: [f('workouts', 'Workout logging'), f('weight', 'Weight'), f('measurements', 'Measurements', false), f('steps', 'Steps'), f('water', 'Water intake')],
    widgets: [w('water', 'Water intake', 3, 2), w('workout', 'Latest workout', 3, 3)].map(widget => ({ ...widget, defaultOn: false })),
  },
  {
    id: 'sleep', name: 'Sleep Tracking', tagline: 'Rest, rhythm and consistency', icon: Moon, ready: true,
    features: [f('targets', 'Sleep target'), f('consistency', 'Consistency score'), f('history', 'Sleep history')],
    widgets: [w('lastNight', 'Last night', 3, 2), w('trend', 'Sleep trend', 3, 3)].map(widget => ({ ...widget, defaultOn: false })),
  },
  {
    id: 'supplements', name: 'Supplements & Routines', tagline: 'Stacks, doses and daily routines', icon: Pill, ready: true,
    features: [f('reminders', 'In-app reminders'), f('dosage', 'Dosage info'), f('history', 'Taken / skipped history'), f('routines', 'Morning & evening routines')],
    widgets: [w('stack', "Today's stack", 3, 3), w('routine', 'Routine', 3, 3)].map(widget => ({ ...widget, defaultOn: false })),
  },
  {
    id: 'finance', name: 'Personal Finance', tagline: 'Spending, budgets and savings', icon: Wallet, ready: true,
    features: [f('expenses', 'Income & expenses'), f('budgets', 'Budgets'), f('savings', 'Savings goals')],
    widgets: [w('spending', 'Spending this month', 4, 3), w('budget', 'Budget status', 3, 3)],
  },
  {
    id: 'journal', name: 'Journal & Reflection', tagline: 'Mood, gratitude and reviews', icon: BookHeart, ready: true,
    features: [f('entries', 'Daily journal'), f('mood', 'Mood tracking'), f('gratitude', 'Gratitude'), f('weeklyReview', 'Weekly review')],
    widgets: [w('mood', 'Mood', 3, 2), w('prompt', 'Reflection prompt', 3, 3)].map(widget => ({ ...widget, defaultOn: false })),
  },
  {
    id: 'study', name: 'Study / Work Tracker', tagline: 'Focus sessions and productivity', icon: Timer, ready: true,
    features: [f('timer', 'Focus timer'), f('subjects', 'Subjects'), f('reports', 'Productivity reports', false)],
    widgets: [w('focus', 'Focus timer', 3, 3), w('week', 'This week', 3, 3)],
  },
  {
    id: 'projects', name: 'Projects & Milestones', tagline: 'Deadlines, status and timelines', icon: FolderKanban, ready: true,
    features: [f('milestones', 'Milestones'), f('status', 'Status tracking'), f('timeline', 'Timeline', false)],
    widgets: [w('active', 'Active projects', 4, 3), w('deadlines', 'Next milestones', 3, 3)],
  },
  {
    id: 'reading', name: 'Reading Tracker', tagline: 'Books, progress and ratings', icon: BookOpen, ready: true,
    features: [f('books', 'Books'), f('articles', 'Articles', false), f('pages', 'Page tracking'), f('goals', 'Reading goals'), f('ratings', 'Ratings')],
    widgets: [w('current', 'Currently reading', 3, 3), w('goal', 'Reading goal', 3, 2)].map(widget => ({ ...widget, defaultOn: false })),
  },
  {
    id: 'travel', name: 'Travel Planner', tagline: 'Trips, itineraries and packing', icon: Plane, ready: true,
    features: [f('itinerary', 'Itineraries'), f('packing', 'Packing lists'), f('budget', 'Trip budgets'), f('history', 'Travel history', false)],
    widgets: [w('next', 'Next trip', 4, 3), w('packing', 'Packing list', 3, 3)].map(widget => ({ ...widget, defaultOn: false })),
  },
]

export const MODULE_MAP: Record<ModuleId, ModuleDef> = Object.fromEntries(MODULES.map((m) => [m.id, m])) as Record<ModuleId, ModuleDef>
export const widgetKey = (m: ModuleId, id: string) => `${m}:${id}`
