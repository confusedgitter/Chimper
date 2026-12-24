import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Archive, ArrowLeft, ArchiveRestore, CalendarDays, ListChecks, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react'
import { Button, Check, Field, Glass, PageHeader, Progress, Sheet, Tabs, fieldCls } from '../../design/ui'
import type { Priority, ProjectMilestoneRecord, ProjectRecord, ProjectStatus } from '../../db/schema'
import { addMilestone, addProject, archiveProject, assignTaskProject, editMilestone, editProject, removeMilestone, restoreProject, setMilestoneDone } from '../../db/projectsRepo'
import { useMilestones, useProjects, useTasks } from '../../stores/live'
import { useSettings } from '../../stores/settings'
import { dateKey, fmtDate } from '../../lib/dates'
import { PRIORITY_LABEL, STATUSES, STATUS_LABEL, filterProjects, isMilestoneOverdue, milestoneStats, milestonesOf, projectDeadline, projectProgress, projectTaskStats, sortProjects, type ProjectView } from './logic'

const STATUS_TONE: Record<ProjectStatus, string> = {
  planning: 'bg-sky-400/20 text-sky-200', active: 'bg-emerald-400/20 text-emerald-200', on_hold: 'bg-amber-300/20 text-amber-200',
  completed: 'bg-accent/25 text-ink', archived: 'bg-white/10 text-ink-dim',
}
const PRIO_DOT: Record<Priority, string> = { high: 'bg-rose-400', medium: 'bg-amber-300', low: 'bg-sky-300' }
const EDITABLE_STATUSES = STATUSES.filter((s) => s !== 'archived')

export function ProjectsPage() {
  const [params, setParams] = useSearchParams()
  const projects = useProjects()
  const id = params.get('project')
  const selected = id ? projects.find((p) => p.id === id) : undefined
  if (selected) return <ProjectDetail project={selected} onBack={() => setParams({}, { replace: true })} />
  return <ProjectList onOpen={(pid) => setParams({ project: pid })} />
}

function StatusPill({ status }: { status: ProjectStatus }) {
  return <span className={`rounded-full px-2 py-0.5 text-xs ${STATUS_TONE[status]}`}>{STATUS_LABEL[status]}</span>
}

function DeadlineText({ p, today }: { p: ProjectRecord; today: string }) {
  if (!p.targetDate) return <span className="text-ink-faint">No deadline</span>
  const d = projectDeadline(p, today)
  return <span className={`flex items-center gap-1 ${d.overdue ? 'text-rose-300' : ''}`}><CalendarDays size={12} />{fmtDate(p.targetDate, today)}{d.overdue && ' · overdue'}</span>
}

function ProjectList({ onOpen }: { onOpen: (id: string) => void }) {
  const projects = useProjects(), milestones = useMilestones(), tasks = useTasks()
  const [view, setView] = useState<ProjectView>('active')
  const [edit, setEdit] = useState(false)
  const today = dateKey()
  const list = sortProjects(filterProjects(projects, view))
  const empty: Record<ProjectView, string> = {
    active: 'No active projects. Create one to start tracking milestones and linking planner tasks.',
    all: 'No projects yet.', closed: 'No completed or archived projects.',
  }
  return (
    <>
      <PageHeader title="Projects & Milestones" subtitle={`${filterProjects(projects, 'active').length} active`}
        actions={<Button variant="primary" aria-label="New project" onClick={() => setEdit(true)}><Plus size={16} /><span className="hidden sm:inline">New project</span></Button>} />
      <Tabs value={view} onChange={setView} options={[{ id: 'active', label: 'Active' }, { id: 'all', label: 'All' }, { id: 'closed', label: 'Completed & archived' }]} />
      <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
        {list.length === 0 && <Glass className="p-6 text-sm text-ink-faint md:col-span-2 xl:col-span-3">{empty[view]}</Glass>}
        {list.map((p) => {
          const ms = milestoneStats(milestones.filter((m) => m.projectId === p.id), today)
          const ts = projectTaskStats(tasks, p.id)
          return (
            <Glass key={p.id} className="min-w-0 p-4">
              <button className="block w-full min-w-0 text-left" onClick={() => onOpen(p.id)} aria-label={`Open project ${p.name}`}>
                <div className="mb-1 flex items-start justify-between gap-2"><h2 className="min-w-0 line-clamp-2 text-base font-medium [overflow-wrap:anywhere]">{p.name}</h2><StatusPill status={p.status} /></div>
                <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-dim">
                  <span className="flex items-center gap-1"><i className={`size-2 rounded-full ${PRIO_DOT[p.priority]}`} />{PRIORITY_LABEL[p.priority]}</span>
                  <DeadlineText p={p} today={today} />
                </div>
                <Progress value={projectProgress(ms, ts)} />
                <div className="mt-2 flex flex-wrap justify-between gap-x-3 text-xs text-ink-dim">
                  <span>{ms.total ? `${ms.done}/${ms.total} milestones` : 'No milestones'}{ms.overdue > 0 && <span className="text-rose-300"> · {ms.overdue} overdue</span>}</span>
                  <span>{ts.total ? `${ts.done}/${ts.total} tasks` : 'No linked tasks'}</span>
                </div>
              </button>
            </Glass>
          )
        })}
      </div>
      {edit && <ProjectEditor onClose={() => setEdit(false)} onSaved={onOpen} />}
    </>
  )
}

function ProjectDetail({ project: p, onBack }: { project: ProjectRecord; onBack: () => void }) {
  const features = useSettings((s) => s.settings.modules.projects.features)
  const milestones = useMilestones(), tasks = useTasks()
  const [editing, setEditing] = useState(false)
  const [ms, setMs] = useState<ProjectMilestoneRecord | 'new' | null>(null)
  const today = dateKey()
  const mine = milestonesOf(milestones, p.id)
  const mstats = milestoneStats(mine, today)
  const tstats = projectTaskStats(tasks, p.id)
  const unlinked = tasks.filter((t) => !t.deletedAt && !t.parentId && !t.projectId && t.status === 'pending')
  const archived = p.status === 'archived'
  return (
    <>
      <button className="mb-2 flex items-center gap-1 text-sm text-ink-dim hover:text-ink" onClick={onBack}><ArrowLeft size={15} />All projects</button>
      <PageHeader title={p.name} subtitle={p.description}
        actions={<>
          <Button aria-label="Edit project" onClick={() => setEditing(true)}><Pencil size={16} /><span className="hidden sm:inline">Edit</span></Button>
          {archived
            ? <Button aria-label="Restore project" onClick={() => void restoreProject(p.id)}><ArchiveRestore size={16} /><span className="hidden sm:inline">Restore</span></Button>
            : <Button aria-label="Archive project" onClick={() => void archiveProject(p.id)}><Archive size={16} /><span className="hidden sm:inline">Archive</span></Button>}
        </>} />
      <Glass className="mb-3 p-4">
        <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-ink-dim">
          {features.status && <StatusPill status={p.status} />}
          <span className="flex items-center gap-1"><i className={`size-2 rounded-full ${PRIO_DOT[p.priority]}`} />{PRIORITY_LABEL[p.priority]} priority</span>
          {p.startDate && <span>Starts {fmtDate(p.startDate, today)}</span>}
          <DeadlineText p={p} today={today} />
        </div>
        <Progress value={projectProgress(mstats, tstats)} />
        <div className="mt-2 text-xs text-ink-dim">{Math.round(projectProgress(mstats, tstats) * 100)}% · {mstats.total ? 'based on milestones' : tstats.total ? 'based on linked tasks' : 'add milestones or link tasks to track progress'}</div>
        {!archived && p.status !== 'completed' && <Button className="mt-3" onClick={() => void editProject(p.id, { status: 'completed' })}>Mark project completed</Button>}
        {p.status === 'completed' && <Button className="mt-3" onClick={() => void editProject(p.id, { status: 'active' })}><RotateCcw size={15} />Reopen project</Button>}
      </Glass>

      <Glass className="mb-3 p-4">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-sm font-medium text-ink-dim">Planner tasks · {tstats.done}/{tstats.total} done</h2>
          <Link to={`/m/planner?project=${p.id}`} className="flex min-h-11 items-center gap-1.5 rounded-xl bg-white/10 px-3 text-sm hover:bg-white/15 md:min-h-9"><ListChecks size={15} className="text-accent" />View tasks</Link>
        </div>
        {unlinked.length > 0 && (
          <select aria-label="Link an existing task" className={fieldCls} value="" onChange={(e) => e.target.value && void assignTaskProject(e.target.value, p.id)}>
            <option value="">Link an existing planner task…</option>
            {unlinked.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
          </select>
        )}
        <p className="mt-2 text-xs text-ink-faint">Tasks live in the planner. Recurring tasks are linked but not counted.</p>
      </Glass>

      {features.milestones && (
        <Glass className="p-4">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-sm font-medium text-ink-dim">Milestones · {mstats.done}/{mstats.total} complete{mstats.overdue > 0 && <span className="text-rose-300"> · {mstats.overdue} overdue</span>}</h2>
            <Button size="sm" aria-label="Add milestone" onClick={() => setMs('new')}><Plus size={15} />Add</Button>
          </div>
          {mine.length === 0 ? <p className="py-3 text-sm text-ink-faint">No milestones yet. Break the project into checkpoints.</p> : (
            <div className="divide-y divide-white/8">
              {mine.map((m) => {
                const late = isMilestoneOverdue(m, today)
                return (
                  <div key={m.id} className="flex items-start gap-3 py-2.5">
                    <Check done={m.done} onChange={(v) => void setMilestoneDone(m.id, v)} label={`${m.done ? 'Reopen' : 'Complete'} milestone ${m.title}`} />
                    <button className="min-w-0 flex-1 text-left" onClick={() => setMs(m)} aria-label={`Edit milestone ${m.title}`}>
                      <div className={m.done ? 'text-ink-faint line-through' : ''}>{m.title}</div>
                      {m.description && <div className="truncate text-xs text-ink-faint">{m.description}</div>}
                      <div className={`text-xs ${late ? 'text-rose-300' : 'text-ink-dim'}`}>
                        {m.done && m.completedAt ? `Completed ${new Date(m.completedAt).toLocaleDateString()}` : m.targetDate ? `${late ? 'Overdue · ' : ''}${fmtDate(m.targetDate, today)}` : 'No date'}
                      </div>
                    </button>
                  </div>
                )
              })}
            </div>
          )}
        </Glass>
      )}
      {editing && <ProjectEditor project={p} onClose={() => setEditing(false)} />}
      {ms && <MilestoneEditor projectId={p.id} milestone={ms === 'new' ? undefined : ms} onClose={() => setMs(null)} />}
    </>
  )
}

function ProjectEditor({ project, onClose, onSaved }: { project?: ProjectRecord; onClose: () => void; onSaved?: (id: string) => void }) {
  const [name, setName] = useState(project?.name ?? '')
  const [description, setDescription] = useState(project?.description ?? '')
  const [startDate, setStartDate] = useState(project?.startDate ?? '')
  const [targetDate, setTargetDate] = useState(project?.targetDate ?? '')
  const [status, setStatus] = useState<ProjectStatus>(project?.status ?? 'planning')
  const [priority, setPriority] = useState<Priority>(project?.priority ?? 'medium')
  const bad = !!startDate && !!targetDate && targetDate < startDate
  const save = async () => {
    if (!name.trim() || bad) return
    const body = { name: name.trim(), description: description.trim() || undefined, startDate: startDate || undefined, targetDate: targetDate || undefined, priority }
    if (project) await editProject(project.id, project.status === 'archived' ? body : { ...body, status: status === 'archived' ? 'active' : status })
    else { const c = await addProject({ ...body, status: status === 'archived' ? 'planning' : status }); onSaved?.(c.id) }
    onClose()
  }
  return (
    <Sheet title={project ? 'Edit project' : 'New project'} onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void save() }}>
        <Field label="Name"><input autoFocus required className={fieldCls} value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Description (optional)"><textarea className={fieldCls + ' py-2'} rows={2} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Start date"><input type="date" className={fieldCls} value={startDate} onChange={(e) => setStartDate(e.target.value)} /></Field>
          <Field label="Target completion"><input type="date" className={fieldCls} value={targetDate} min={startDate || undefined} onChange={(e) => setTargetDate(e.target.value)} /></Field>
        </div>
        {bad && <p className="text-xs text-rose-300">Target date is before the start date.</p>}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Status">
            {project?.status === 'archived' ? <div className={fieldCls + ' flex items-center text-ink-dim'}>Archived (use Restore)</div> :
              <select className={fieldCls} value={status} onChange={(e) => setStatus(e.target.value as ProjectStatus)}>{EDITABLE_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}</select>}
          </Field>
          <Field label="Priority"><select className={fieldCls} value={priority} onChange={(e) => setPriority(e.target.value as Priority)}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select></Field>
        </div>
        <div className="flex pt-2"><Button type="submit" variant="primary" className="ml-auto" disabled={bad}>Save</Button></div>
      </form>
    </Sheet>
  )
}

function MilestoneEditor({ projectId, milestone, onClose }: { projectId: string; milestone?: ProjectMilestoneRecord; onClose: () => void }) {
  const [title, setTitle] = useState(milestone?.title ?? '')
  const [description, setDescription] = useState(milestone?.description ?? '')
  const [targetDate, setTargetDate] = useState(milestone?.targetDate ?? '')
  const save = async () => {
    if (!title.trim()) return
    const body = { title: title.trim(), description: description.trim() || undefined, targetDate: targetDate || undefined }
    if (milestone) await editMilestone(milestone.id, body); else await addMilestone(projectId, body)
    onClose()
  }
  return (
    <Sheet title={milestone ? 'Edit milestone' : 'New milestone'} onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void save() }}>
        <Field label="Title"><input autoFocus required className={fieldCls} value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
        <Field label="Description (optional)"><textarea className={fieldCls + ' py-2'} rows={2} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
        <Field label="Target date (optional)"><input type="date" className={fieldCls} value={targetDate} onChange={(e) => setTargetDate(e.target.value)} /></Field>
        <div className="flex gap-2 pt-2">
          {milestone && <Button type="button" className="text-rose-300" onClick={async () => { await removeMilestone(milestone.id); onClose() }}><Trash2 size={16} />Delete</Button>}
          <Button type="submit" variant="primary" className="ml-auto">Save</Button>
        </div>
      </form>
    </Sheet>
  )
}

