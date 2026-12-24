import { useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ChevronLeft, ChevronRight, Clock, ListChecks, Play, Plus, Repeat, Trash2 } from 'lucide-react'
import { Button, Check, Field, Glass, PageHeader, Progress, Sheet, Tabs, fieldCls } from '../../design/ui'
import type { Priority, TaskContext, TaskRecord } from '../../db/schema'
import { addTask, editTask, removeTask, setTaskDone, startFocus } from '../../db/productivityRepo'
import { useActiveFocus, useProjects, useSessions, useTasks } from '../../stores/live'
import { useSettings } from '../../stores/settings'
import { addDays, dateKey, fmtDate, fmtDuration, fmtTime } from '../../lib/dates'
import { daySummary, matchesProject, isDoneOn, isOverdue, isUpcoming, occursOn, sortTasks, subtasksOf, topLevel, type SortKey } from './logic'
import { taskSec } from '../study/logic'

const PRIO_DOT: Record<Priority, string> = { high: 'bg-rose-400', medium: 'bg-amber-300', low: 'bg-sky-300' }
const CONTEXTS: TaskContext[] = ['general', 'study', 'work', 'personal']
const cap = (s: string) => s[0].toUpperCase() + s.slice(1)

type View = 'day' | 'upcoming' | 'overdue'

export function PlannerPage() {
  const tasks = useTasks()
  const features = useSettings((s) => s.settings.modules.planner.features)
  const [view, setView] = useState<View>('day')
  const [date, setDate] = useState(dateKey())
  const [ctx, setCtx] = useState<TaskContext | 'all'>('all')
  const [prio, setPrio] = useState<Priority | 'all'>('all')
  const [sort, setSort] = useState<SortKey>('time')
  const [params, setParams] = useSearchParams()
  const projectsOn = useSettings((s) => s.settings.modules.projects.enabled)
  const projects = useProjects()
  const projectFilter = projectsOn ? params.get('project') ?? 'all' : 'all' // 'all' | 'none' | project id
  const setProjectFilter = (v: string) => setParams(v === 'all' ? {} : { project: v }, { replace: true })
  const filterProject = projects.find((p) => p.id === projectFilter)
  const [showDone, setShowDone] = useState(true)
  const [edit, setEdit] = useState<TaskRecord | 'new' | null>(null)
  const [quick, setQuick] = useState('')
  const today = dateKey()

  const pass = (t: TaskRecord) => (ctx === 'all' || t.context === ctx) && (prio === 'all' || t.priority === prio) && matchesProject(t, projectFilter)
  const top = useMemo(() => topLevel(tasks).filter(pass), [tasks, ctx, prio, projectFilter]) // eslint-disable-line react-hooks/exhaustive-deps
  const overdue = useMemo(() => sortTasks(top.filter((t) => isOverdue(t, today)), sort), [top, today, sort])
  const upcoming = useMemo(() => sortTasks(top.filter((t) => isUpcoming(t, today)), sort), [top, today, sort])
  const day = useMemo(() => sortTasks(top.filter((t) => occursOn(t, date)), sort).filter((t) => showDone || !isDoneOn(t, date)), [top, date, sort, showDone])
  const sum = daySummary(top, date)
  const overdueAll = topLevel(tasks).filter((t) => isOverdue(t, today)).length

  const submitQuick = async () => {
    const title = quick.trim()
    if (!title) return
    setQuick('')
    await addTask({ title, dueDate: view === 'day' && features.deadlines ? date : undefined, projectId: filterProject?.id })
  }

  return (
    <>
      <PageHeader title="Daily Planner" subtitle={`${sum.done} of ${sum.total} done ${date === today ? 'today' : fmtDate(date, today).toLowerCase()}`}
        actions={<Button variant="primary" onClick={() => setEdit('new')}><Plus size={16} /><span className="hidden sm:inline">New task</span></Button>} />
      <form className="mb-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); void submitQuick() }}>
        <input className={fieldCls} placeholder={view === 'day' ? `Add a task for ${fmtDate(date, today).toLowerCase()}…` : 'Quick add a task…'} value={quick} onChange={(e) => setQuick(e.target.value)} aria-label="Quick add task" />
        <Button variant="primary" type="submit" aria-label="Add task"><Plus size={18} /></Button>
      </form>
      <Tabs value={view} onChange={setView} options={[{ id: 'day', label: 'Day' }, { id: 'upcoming', label: 'Upcoming' }, { id: 'overdue', label: 'Overdue', badge: overdueAll }]} />

      <div className="my-3 flex flex-wrap items-center gap-2 text-sm">
        {view === 'day' && (
          <div className="mr-auto flex items-center gap-1">
            <Button aria-label="Previous day" onClick={() => setDate(addDays(date, -1))} className="px-2"><ChevronLeft size={18} /></Button>
            {features.calendar
              ? <input type="date" aria-label="Pick date" className={fieldCls + ' w-auto'} value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
              : <span className="px-2 font-medium">{fmtDate(date, today)}</span>}
            <Button aria-label="Next day" onClick={() => setDate(addDays(date, 1))} className="px-2"><ChevronRight size={18} /></Button>
            {date !== today && <Button onClick={() => setDate(today)}>Today</Button>}
          </div>
        )}
        <select aria-label="Filter by context" className={fieldCls + ' w-auto'} value={ctx} onChange={(e) => setCtx(e.target.value as TaskContext | 'all')}>
          <option value="all">All contexts</option>{CONTEXTS.map((c) => <option key={c} value={c}>{cap(c)}</option>)}
        </select>
        {features.priorities && <select aria-label="Filter by priority" className={fieldCls + ' w-auto'} value={prio} onChange={(e) => setPrio(e.target.value as Priority | 'all')}>
          <option value="all">Any priority</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option>
        </select>}
        {projectsOn && <select aria-label="Filter by project" className={fieldCls + ' w-auto'} value={projectFilter} onChange={(e) => setProjectFilter(e.target.value)}>
          <option value="all">All projects</option><option value="none">No project</option>
          {projectFilter !== 'all' && projectFilter !== 'none' && !filterProject && <option value={projectFilter}>Unknown project</option>}
          {projects.filter((p) => p.status !== 'archived' || p.id === projectFilter).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>}
        <select aria-label="Sort" className={fieldCls + ' w-auto'} value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
          <option value="time">Sort: time</option><option value="priority">Sort: priority</option><option value="created">Sort: newest</option>
        </select>
        {view === 'day' && <label className="flex min-h-11 items-center gap-1.5 text-ink-dim md:min-h-0"><input type="checkbox" className="size-5 md:size-auto" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> Done</label>}
      </div>

      {view === 'day' && (
        <>
          {sum.total > 0 && <Progress value={sum.done / sum.total} className="mb-3" />}
          {date === today && overdue.length > 0 && (
            <Section title={`Overdue · ${overdue.length}`} tone="text-rose-300">
              {overdue.map((t) => <TaskRow key={t.id} t={t} all={tasks} date={date} today={today} onEdit={setEdit} />)}
            </Section>
          )}
          <Section title={fmtDate(date, today)}>
            {day.length ? day.map((t) => <TaskRow key={t.id} t={t} all={tasks} date={date} today={today} onEdit={setEdit} />)
              : <Empty text={sum.total ? 'Everything here is done.' : 'Nothing planned. Add a task above.'} />}
          </Section>
        </>
      )}
      {view === 'upcoming' && <Section title="Upcoming">{upcoming.length ? upcoming.map((t) => <TaskRow key={t.id} t={t} all={tasks} date={t.dueDate ?? today} today={today} showDate onEdit={setEdit} />) : <Empty text="No upcoming tasks." />}</Section>}
      {view === 'overdue' && <Section title="Overdue" tone="text-rose-300">{overdue.length ? overdue.map((t) => <TaskRow key={t.id} t={t} all={tasks} date={t.dueDate!} today={today} showDate onEdit={setEdit} onReschedule />) : <Empty text="Nothing overdue. Nice." />}</Section>}

      {edit && <TaskEditor task={edit === 'new' ? undefined : edit} defaultDate={view === 'day' ? date : undefined} defaultProject={filterProject?.id} onClose={() => setEdit(null)} />}
    </>
  )
}

const Section = ({ title, tone, children }: { title: string; tone?: string; children: React.ReactNode }) => (
  <Glass className="mb-3 p-3"><h2 className={`mb-1 px-1 text-sm font-medium ${tone ?? 'text-ink-dim'}`}>{title}</h2><div className="divide-y divide-white/8">{children}</div></Glass>
)
const Empty = ({ text }: { text: string }) => <p className="px-1 py-4 text-sm text-ink-faint">{text}</p>

function TaskRow({ t, all, date, today, showDate, onEdit, onReschedule }: {
  t: TaskRecord; all: TaskRecord[]; date: string; today: string; showDate?: boolean; onEdit: (t: TaskRecord) => void; onReschedule?: boolean
}) {
  const nav = useNavigate()
  const sessions = useSessions()
  const active = useActiveFocus()
  const studyOn = useSettings((s) => s.settings.modules.study.enabled)
  const f = useSettings((s) => s.settings.modules.planner.features)
  const done = isDoneOn(t, date)
  const subs = f.subtasks ? subtasksOf(all, t.id) : []
  const focusSec = taskSec(sessions, t.id)
  const proj = useProjects().find((p) => p.id === t.projectId)
  return (
    <div className="py-2.5">
      <div className="flex items-start gap-3">
        <Check done={done} onChange={(v) => void setTaskDone(t, v, date)} label={`${done ? 'Reopen' : 'Complete'} ${t.title}`} />
        <button className="min-h-11 min-w-0 flex-1 text-left md:min-h-0" onClick={() => onEdit(t)}>
          <div className={`line-clamp-2 [overflow-wrap:anywhere] ${done ? 'text-ink-faint line-through' : ''}`}>{t.title}</div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-ink-dim">
            {f.priorities && <span className="flex items-center gap-1"><i className={`size-2 rounded-full ${PRIO_DOT[t.priority]}`} />{cap(t.priority)}</span>}
            {showDate && t.dueDate && <span className={isOverdue(t, today) ? 'text-rose-300' : ''}>{fmtDate(t.dueDate, today)}</span>}
            {t.dueTime && <span className="flex items-center gap-1"><Clock size={11} />{fmtTime(t.dueTime)}</span>}
            {proj && <span className="max-w-full rounded-full bg-accent/20 px-2 [overflow-wrap:anywhere]">{proj.name}</span>}
            {t.context !== 'general' && <span className="rounded-full bg-white/10 px-2">{cap(t.context)}</span>}
            {t.recurrence && <span className="flex items-center gap-1"><Repeat size={11} />{t.recurrence === 'daily' ? 'Daily' : 'Weekly'}</span>}
            {subs.length > 0 && <span className="flex items-center gap-1"><ListChecks size={11} />{subs.filter((s) => s.status === 'completed').length}/{subs.length}</span>}
            {focusSec >= 60 && <span>{fmtDuration(focusSec)} focused</span>}
          </div>
        </button>
        {onReschedule && <Button size="sm" className="px-2 text-xs" onClick={() => void editTask(t.id, { dueDate: today })}>Move to today</Button>}
        {studyOn && !done && !active && (
          <button aria-label={`Start focus on ${t.title}`} className="grid size-11 shrink-0 place-items-center rounded-full bg-white/10 text-accent md:size-8"
            onClick={async () => { await startFocus({ kind: t.context === 'work' ? 'work' : t.context === 'personal' ? 'personal' : 'study', taskId: t.id, subject: t.title }); nav('/m/study') }}>
            <Play size={14} />
          </button>
        )}
      </div>
      {subs.length > 0 && (
        <div className="mt-1.5 ml-10 md:space-y-1">
          {subs.map((s) => (
            <div key={s.id} className="flex min-h-11 items-center gap-2 text-sm md:min-h-0">
              <Check done={s.status === 'completed'} onChange={(v) => void setTaskDone(s, v, date)} label={`Subtask ${s.title}`} />
              <span className={`min-w-0 [overflow-wrap:anywhere] ${s.status === 'completed' ? 'text-ink-faint line-through' : 'text-ink-dim'}`}>{s.title}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function TaskEditor({ task, defaultDate, defaultProject, onClose }: { task?: TaskRecord; defaultDate?: string; defaultProject?: string; onClose: () => void }) {
  const f = useSettings((s) => s.settings.modules.planner.features)
  const tasks = useTasks()
  const [title, setTitle] = useState(task?.title ?? '')
  const [description, setDescription] = useState(task?.description ?? '')
  const [dueDate, setDueDate] = useState(task ? task.dueDate ?? '' : defaultDate ?? '')
  const [dueTime, setDueTime] = useState(task?.dueTime ?? '')
  const [priority, setPriority] = useState<Priority>(task?.priority ?? 'medium')
  const [context, setContext] = useState<TaskContext>(task?.context ?? 'general')
  const [recurrence, setRecurrence] = useState<'' | 'daily' | 'weekly'>(task?.recurrence ?? '')
  const [projectId, setProjectId] = useState(task ? task.projectId ?? '' : defaultProject ?? '')
  const projectsOn = useSettings((s) => s.settings.modules.projects.enabled)
  const projects = useProjects()
  const [sub, setSub] = useState('')
  const subs = task ? subtasksOf(tasks, task.id) : []

  const save = async () => {
    if (!title.trim()) return
    const body = { title: title.trim(), description: description.trim() || undefined, dueDate: dueDate || undefined, dueTime: dueDate && dueTime ? dueTime : undefined,
      priority, context, recurrence: recurrence || undefined }
    // Only touch projectId while the Projects module is on, so disabling it never unlinks tasks.
    if (projectsOn || task?.projectId === undefined) Object.assign(body, { projectId: projectId || undefined })
    if (task) await editTask(task.id, body); else await addTask(body)
    onClose()
  }
  return (
    <Sheet title={task ? 'Edit task' : 'New task'} onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void save() }}>
        <Field label="Title"><input autoFocus className={fieldCls} value={title} onChange={(e) => setTitle(e.target.value)} required /></Field>
        <Field label="Description (optional)"><textarea className={fieldCls + ' py-2'} rows={2} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
        {f.deadlines && <div className="grid grid-cols-2 gap-3">
          <Field label="Due date"><input type="date" className={fieldCls} value={dueDate} onChange={(e) => setDueDate(e.target.value)} /></Field>
          <Field label="Time (optional)"><input type="time" className={fieldCls} value={dueTime} disabled={!dueDate} onChange={(e) => setDueTime(e.target.value)} /></Field>
        </div>}
        <div className="grid grid-cols-2 gap-3">
          {f.priorities && <Field label="Priority"><select className={fieldCls} value={priority} onChange={(e) => setPriority(e.target.value as Priority)}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select></Field>}
          <Field label="Context"><select className={fieldCls} value={context} onChange={(e) => setContext(e.target.value as TaskContext)}>{CONTEXTS.map((c) => <option key={c} value={c}>{cap(c)}</option>)}</select></Field>
        </div>
        {projectsOn && <Field label="Project"><select className={fieldCls} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
          <option value="">No project</option>
          {projects.filter((p) => p.status !== 'archived' || p.id === projectId).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select></Field>}
        {f.recurring && <Field label="Repeats"><select className={fieldCls} value={recurrence} onChange={(e) => setRecurrence(e.target.value as '' | 'daily' | 'weekly')} disabled={!dueDate}>
          <option value="">Does not repeat</option><option value="daily">Every day</option><option value="weekly">Every week (same weekday)</option></select></Field>}
        {f.subtasks && task && (
          <div>
            <div className="mb-1 text-xs text-ink-dim">Subtasks</div>
            {subs.map((s) => (
              <div key={s.id} className="flex items-center gap-2 py-1 text-sm">
                <Check done={s.status === 'completed'} onChange={(v) => void setTaskDone(s, v, dateKey())} label={`Subtask ${s.title}`} />
                <span className="flex-1">{s.title}</span>
                <button type="button" aria-label={`Delete subtask ${s.title}`} className="text-ink-faint" onClick={() => void removeTask(s.id)}><Trash2 size={15} /></button>
              </div>
            ))}
            <div className="mt-1 flex gap-2">
              <input className={fieldCls} placeholder="Add subtask" value={sub} onChange={(e) => setSub(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (sub.trim()) { void addTask({ title: sub.trim(), parentId: task.id, context: task.context, dueDate: task.dueDate }); setSub('') } } }} />
            </div>
          </div>
        )}
        <div className="flex gap-2 pt-2">
          {task && <Button type="button" className="text-rose-300" onClick={async () => { await removeTask(task.id); onClose() }}><Trash2 size={16} />Delete</Button>}
          <Button type="submit" variant="primary" className="ml-auto">Save</Button>
        </div>
      </form>
    </Sheet>
  )
}
