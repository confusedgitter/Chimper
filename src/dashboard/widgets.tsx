import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight } from 'lucide-react'
import { Check, Progress } from '../design/ui'
import { setHabitDone, setTaskDone } from '../db/productivityRepo'
import { useActiveFocus, useFinanceBudgets, useFinanceTransactions, useGoals, useMilestones, useProjects, useHabitEntries, useHabits, useSessions, useTasks } from '../stores/live'
import { dateKey, fmtDate, fmtDuration, fmtTime, parseKey, WEEKDAY_SHORT } from '../lib/dates'
import { daySummary, isDoneOn, isOverdue, isUpcoming, occursOn, sortTasks, topLevel } from '../modules/planner/logic'
import { goalProgress, isScheduled, streaks } from '../modules/habits/logic'
import { elapsedMs, totalSec, weekTotals } from '../modules/study/logic'
import { FocusControls } from '../modules/study/StudyPage'
import { filterProjects, isMilestoneOverdue, milestoneStats, nextMilestones, projectDeadline, projectProgress, projectTaskStats, sortProjects } from '../modules/projects/logic'
import { categoryLabel } from '../modules/finance/categories'
import { monthBudgets, monthLabel, monthOf, monthTotals, spentByCategory } from '../modules/finance/logic'
import { formatPaise } from '../modules/finance/money'
import { clock, useNow } from '../modules/study/useNow'

const More = ({ to, children }: { to: string; children: ReactNode }) => (
  <div className="mt-auto pt-3">
    <Link to={to} className="group flex min-h-11 w-full items-center justify-between gap-1.5 rounded-xl border border-white/15 bg-white/10 px-2.5 py-2.5 text-[13px] md:px-3 font-medium text-ink transition hover:border-accent/50 hover:bg-white/20 focus-visible:bg-white/20 active:scale-[0.98] active:bg-white/25">
      <span className="min-w-0 truncate">{children}</span><ArrowRight size={16} className="shrink-0 text-accent transition group-hover:translate-x-0.5" aria-hidden />
    </Link>
  </div>
)
const Empty = ({ children, to, cta }: { children: ReactNode; to?: string; cta?: string }) => (
  <div className="my-auto py-1 text-sm text-ink-faint">
    <p>{children}</p>
    {to && <Link to={to} className="mt-1.5 inline-flex min-h-11 items-center gap-1 text-accent hover:underline md:min-h-0">{cta ?? 'Get started'}<ArrowRight size={14} aria-hidden /></Link>}
  </div>
)

export function TodayTasks() {
  const tasks = useTasks()
  const today = dateKey()
  const list = sortTasks(topLevel(tasks).filter((t) => isOverdue(t, today) || (occursOn(t, today) && !isDoneOn(t, today))), 'time')
  const s = daySummary(tasks, today)
  return (
    <>
      <div className="mb-1 text-xs text-ink-dim">{s.done}/{s.total} done today{list.some((t) => isOverdue(t, today)) && ' · some overdue'}</div>
      {s.total > 0 && <Progress value={s.done / s.total} className="mb-2" />}
      <div className="min-h-0 flex-1 overflow-y-auto md:space-y-1.5">
        {list.length === 0 ? <Empty to={s.total ? undefined : '/m/planner'} cta="Plan your day">{s.total ? 'All done for today 🎉' : 'Nothing planned today.'}</Empty> : list.map((t) => (
          <div key={t.id} className="flex min-h-11 items-center gap-2.5 text-sm md:min-h-0">
            <Check done={false} onChange={() => void setTaskDone(t, true, today)} label={`Complete ${t.title}`} />
            <span className="min-w-0 flex-1 truncate">{t.title}</span>
            {isOverdue(t, today) ? <span className="text-xs text-rose-300">overdue</span> : t.dueTime && <span className="text-xs text-ink-dim">{fmtTime(t.dueTime)}</span>}
          </div>))}
      </div>
      <More to="/m/planner">Open planner</More>
    </>
  )
}
export function Upcoming() {
  const tasks = useTasks()
  const today = dateKey()
  const list = sortTasks(topLevel(tasks).filter((t) => isUpcoming(t, today) && t.dueDate), 'time').slice(0, 6)
  return <>
    <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto">{list.length === 0 ? <Empty>No upcoming deadlines. Set a due date on a task to see it here.</Empty> : list.map((t) => (
      <div key={t.id} className="flex justify-between gap-2 text-sm"><span className="truncate">{t.title}</span><span className="shrink-0 text-xs text-ink-dim">{fmtDate(t.dueDate!, today)}</span></div>))}</div>
    <More to="/m/planner">Open planner</More></>
}
export function DailySummary() {
  const tasks = useTasks(), habits = useHabits(), entries = useHabitEntries(), sessions = useSessions()
  const today = dateKey()
  const t = daySummary(tasks, today)
  const due = habits.filter((h) => !h.archivedAt && isScheduled(h, today))
  const hDone = due.filter((h) => entries.some((e) => e.habitId === h.id && e.date === today)).length
  const total = t.total + due.length, done = t.done + hDone
  return <>
    <div className="flex flex-wrap items-end gap-x-6 gap-y-2">
      <div><div className="stat text-3xl">{total ? Math.round((done / total) * 100) : 0}%</div><div className="text-xs text-ink-dim">of today complete</div></div>
      <div className="text-sm whitespace-nowrap text-ink-dim"><div>Tasks {t.done}/{t.total}</div><div>Habits {hDone}/{due.length}</div><div>Focus {fmtDuration(totalSec(sessions, today))}</div></div>
    </div>
    <Progress value={total ? done / total : 0} className="mt-3" />
    <More to="/m/planner">Open planner</More></>
}
export function HabitsToday() {
  const habits = useHabits(), entries = useHabitEntries()
  const today = dateKey()
  const list = habits.filter((h) => !h.archivedAt && isScheduled(h, today))
  return <>
    <div className="min-h-0 flex-1 overflow-y-auto md:space-y-1.5">{list.length === 0 ? <Empty to="/m/habits" cta="Add a habit">No habits scheduled today.</Empty> : list.map((h) => {
      const dates = new Set(entries.filter((e) => e.habitId === h.id).map((e) => e.date))
      return <div key={h.id} className="flex min-h-11 items-center gap-2.5 text-sm md:min-h-0">
        <Check done={dates.has(today)} onChange={(v) => void setHabitDone(h.id, today, v)} label={`${h.title} today`} />
        <span className="min-w-0 flex-1 truncate">{h.title}</span><span className="text-xs text-ink-dim">🔥 {streaks(h, dates, today).current}</span></div>
    })}</div><More to="/m/habits">Open habits</More></>
}
export function GoalsWidget() {
  const goals = useGoals().filter((g) => g.status === 'active').slice(0, 4)
  return <>
    <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto">{goals.length === 0 ? <Empty to="/m/habits?tab=goals" cta="Set a goal">No active goals.</Empty> : goals.map((g) => (
      <div key={g.id}><div className="mb-1 flex justify-between text-sm"><span className="truncate">{g.title}</span><span className="text-xs text-ink-dim">{Math.round(goalProgress(g) * 100)}%</span></div><Progress value={goalProgress(g)} /></div>))}</div>
    <More to="/m/habits?tab=goals">Open goals</More></>
}
export function FocusWidget() {
  const active = useActiveFocus(), sessions = useSessions()
  const now = useNow(!!active?.resumedAt)
  return <>
    <div className="mb-2 text-xs text-ink-dim">{active ? 'Session in progress' : `${fmtDuration(totalSec(sessions, dateKey()))} focused today`}</div>
    <div className="flex flex-1 items-center justify-center overflow-y-auto">{active && <span className="sr-only">{clock(elapsedMs(active, now))}</span>}<div className="w-full"><FocusControls compact /></div></div>
    <More to="/m/study">Open tracker</More></>
}
export function WeekFocus() {
  const sessions = useSessions()
  const today = dateKey()
  const week = weekTotals(sessions, today), max = Math.max(1, ...week.map((d) => d.sec))
  return <>
    <div className="mb-2 stat text-2xl">{fmtDuration(week.reduce((n, d) => n + d.sec, 0))}<span className="ml-2 text-xs font-normal text-ink-dim">this week</span></div>
    <div className="flex min-h-0 flex-1 items-end gap-1.5">{week.map((d) => (
      <div key={d.date} className="flex h-full flex-1 flex-col items-center justify-end gap-1"><div className="w-full rounded-t-md bg-gradient-to-t from-accent to-accent-2" style={{ height: d.sec ? `${Math.max(6, (d.sec / max) * 75)}%` : 2, opacity: d.date === today ? 1 : 0.6 }} />
        <span className="text-[10px] text-ink-dim">{WEEKDAY_SHORT[parseKey(d.date).getDay()][0]}</span></div>))}</div>
    <More to="/m/study">Open tracker</More></>
}


export function ActiveProjects() {
  const projects = useProjects(), milestones = useMilestones(), tasks = useTasks()
  const today = dateKey()
  const active = sortProjects(filterProjects(projects, 'active'))
  const list = active.slice(0, 4)
  return <>
    <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto">{list.length === 0 ? <Empty to="/m/projects" cta="Create a project">No active projects yet.</Empty> : list.map((p) => {
      const ms = milestoneStats(milestones.filter((m) => m.projectId === p.id), today)
      const pr = projectProgress(ms, projectTaskStats(tasks, p.id))
      const d = projectDeadline(p, today)
      return <Link key={p.id} to={`/m/projects?project=${p.id}`} className="block rounded-xl px-1 py-0.5 hover:bg-white/8 focus-visible:bg-white/8">
        <div className="mb-1 flex justify-between gap-2 text-sm"><span className="truncate">{p.name}</span><span className="shrink-0 text-xs text-ink-dim">{Math.round(pr * 100)}%</span></div>
        <Progress value={pr} />
        <div className="mt-1 flex justify-between text-xs text-ink-dim"><span>{ms.total ? `${ms.done}/${ms.total} milestones` : 'No milestones'}</span>
          {p.targetDate && <span className={d.overdue ? 'text-rose-300' : ''}>{d.overdue ? 'overdue' : fmtDate(p.targetDate, today)}</span>}</div>
      </Link>
    })}</div>
    {active.length > list.length && <div className="pt-1 text-xs text-ink-faint">+{active.length - list.length} more</div>}
    <More to="/m/projects">Open projects</More></>
}
export function NextMilestones() {
  const projects = useProjects(), milestones = useMilestones()
  const today = dateKey()
  const list = nextMilestones(projects, milestones, 5)
  return <>
    <div className="min-h-0 flex-1 space-y-1 overflow-y-auto">{list.length === 0 ? <Empty>No open milestones. Add milestones to a project to see what is next.</Empty> : list.map(({ milestone: m, project: p }) => (
      <Link key={m.id} to={`/m/projects?project=${p.id}`} className="block rounded-xl px-1 py-1 text-sm hover:bg-white/8 focus-visible:bg-white/8">
        <div className="flex justify-between gap-2"><span className="truncate">{m.title}</span>
          <span className={`shrink-0 text-xs ${isMilestoneOverdue(m, today) ? 'text-rose-300' : 'text-ink-dim'}`}>{m.targetDate ? fmtDate(m.targetDate, today) : 'no date'}</span></div>
        <div className="truncate text-xs text-ink-faint">{p.name}</div></Link>))}</div>
    <More to="/m/projects">Open projects</More></>
}

export function SpendingWidget() {
  const txs = useFinanceTransactions()
  const month = monthOf(dateKey())
  const t = monthTotals(txs, month)
  const top = Object.entries(spentByCategory(txs, month)).sort((a, b) => b[1] - a[1])[0]
  return <>
    {t.count === 0 ? <Empty to="/m/finance" cta="Add a transaction">No transactions in {monthLabel(month)} yet.</Empty> : <>
      <div className="text-xs text-ink-dim">Spent in {monthLabel(month)}</div>
      <div className="stat text-3xl">{formatPaise(t.expense, true)}</div>
      <div className="mt-2 space-y-0.5 text-sm text-ink-dim">
        <div className="flex justify-between"><span>Income</span><span className="text-emerald-300">{formatPaise(t.income, true)}</span></div>
        <div className="flex justify-between"><span>Net</span><span className={t.net < 0 ? 'text-rose-300' : ''}>{t.net < 0 ? '−' : ''}{formatPaise(Math.abs(t.net), true)}</span></div>
        {top && <div className="flex justify-between"><span>Top category</span><span className="truncate pl-2">{categoryLabel(top[0])}</span></div>}
      </div></>}
    <More to="/m/finance">Open finance</More></>
}
export function BudgetWidget() {
  const budgets = useFinanceBudgets(), txs = useFinanceTransactions()
  const month = monthOf(dateKey())
  const mb = monthBudgets(budgets, txs, month)
  const rows = [...(mb.overall ? [{ label: 'Overall', s: mb.overall }] : []), ...mb.categories.slice(0, mb.overall ? 2 : 3).map((s) => ({ label: categoryLabel(s.budget.categoryId), s }))]
  return <>
    <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto">{rows.length === 0 ? <Empty to="/m/finance?tab=budgets" cta="Set a budget">No budget set for {monthLabel(month)}.</Empty> : rows.map(({ label, s }) => (
      <div key={s.budget.id}>
        <div className="mb-1 flex justify-between gap-2 text-sm"><span className="truncate">{label}</span><span className={`shrink-0 text-xs ${s.exceeded ? 'text-rose-300' : 'text-ink-dim'}`}>{s.exceeded ? `over by ${formatPaise(s.over, true)}` : `${formatPaise(s.remaining, true)} left`}</span></div>
        <Progress value={s.ratio} className={s.exceeded ? '[&>div]:from-rose-500 [&>div]:to-rose-400' : ''} />
        <div className="mt-0.5 text-xs text-ink-faint">{formatPaise(s.spent, true)} of {formatPaise(s.limit, true)}</div>
      </div>))}</div>
    <More to="/m/finance?tab=budgets">Open budgets</More></>
}
