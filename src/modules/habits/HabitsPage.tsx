import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Archive, ArchiveRestore, Flame, Pencil, Plus, Target, Trash2 } from 'lucide-react'
import { Button, Check, EmptyState, Field, Glass, PageHeader, Progress, Sheet, Tabs, fieldCls } from '../../design/ui'
import type { GoalRecord, HabitRecord, Milestone } from '../../db/schema'
import { addGoal, addHabit, archiveHabit, editGoal, editHabit, removeGoal, removeHabit, setHabitDone } from '../../db/productivityRepo'
import { useGoals, useHabitEntries, useHabits } from '../../stores/live'
import { useSettings } from '../../stores/settings'
import { WEEKDAY_SHORT, dateKey, fmtDate } from '../../lib/dates'
import { goalProgress, isScheduled, streaks, weekOverview } from './logic'
import { askConfirm, notify } from '../../stores/feedback'

const doneMap = (entries: { habitId: string; date: string }[]) => {
  const m = new Map<string, Set<string>>()
  for (const e of entries) (m.get(e.habitId) ?? m.set(e.habitId, new Set()).get(e.habitId)!).add(e.date)
  return m
}
export function HabitsPage() {
  const features = useSettings((s) => s.settings.modules.habits.features)
  const [params, setParams] = useSearchParams()
  const tab: 'habits' | 'goals' = params.get('tab') === 'goals' ? 'goals' : 'habits'
  const setTab = (t: 'habits' | 'goals') => setParams(t === 'goals' ? { tab: 'goals' } : {}, { replace: true })
  return (
    <>
      <PageHeader title="Habits & Goals" subtitle="Small daily wins, steady progress" />
      {features.goals && <div className="mb-3"><Tabs value={tab} onChange={setTab} options={[{ id: 'habits', label: 'Habits' }, { id: 'goals', label: 'Goals' }]} /></div>}
      {tab === 'habits' || !features.goals ? <HabitsView /> : <GoalsView />}
    </>
  )
}

function HabitsView() {
  const habits = useHabits()
  const entries = useHabitEntries()
  const features = useSettings((s) => s.settings.modules.habits.features)
  const [edit, setEdit] = useState<HabitRecord | 'new' | null>(null)
  const [showArchived, setShowArchived] = useState(false)
  const today = dateKey()
  const done = useMemo(() => doneMap(entries), [entries])
  const active = habits.filter((h) => !h.archivedAt).sort((a, b) => a.createdAt - b.createdAt)
  const archived = habits.filter((h) => h.archivedAt)
  const dueToday = active.filter((h) => isScheduled(h, today))
  const doneToday = dueToday.filter((h) => done.get(h.id)?.has(today)).length
  return (
    <>
      <Glass className="mb-3 flex items-center gap-4 p-4">
        <div className="text-3xl font-semibold">{doneToday}<span className="text-lg text-ink-dim">/{dueToday.length}</span></div>
        <div className="flex-1"><div className="text-sm text-ink-dim">habits done today</div><Progress value={dueToday.length ? doneToday / dueToday.length : 0} className="mt-2" /></div>
        <Button variant="primary" onClick={() => setEdit('new')}><Plus size={16} /><span className="hidden sm:inline">New habit</span></Button>
      </Glass>
      {active.length === 0 && <Glass><EmptyState icon={Flame} title="No habits yet" hint="Pick something small you can do most days. Streaks build from there." action={<Button variant="primary" onClick={() => setEdit('new')}><Plus size={16} /> New habit</Button>} /></Glass>}
      <div className="space-y-3">
        {active.map((h) => <HabitCard key={h.id} h={h} dates={done.get(h.id) ?? new Set()} today={today} history={features.history} showStreaks={features.streaks} onEdit={() => setEdit(h)} />)}
      </div>
      {archived.length > 0 && (
        <div className="mt-4">
          <button className="text-sm text-ink-dim" onClick={() => setShowArchived(!showArchived)}>{showArchived ? 'Hide' : 'Show'} archived ({archived.length})</button>
          {showArchived && archived.map((h) => (
            <Glass key={h.id} className="mt-2 flex items-center justify-between p-3 text-sm"><span className="text-ink-dim">{h.title}</span>
              <Button onClick={() => void archiveHabit(h.id, false)}><ArchiveRestore size={15} />Restore</Button></Glass>
          ))}
        </div>
      )}
      {edit && <HabitEditor habit={edit === 'new' ? undefined : edit} onClose={() => setEdit(null)} />}
    </>
  )
}

function HabitCard({ h, dates, today, history, showStreaks, onEdit }: { h: HabitRecord; dates: Set<string>; today: string; history: boolean; showStreaks: boolean; onEdit: () => void }) {
  const s = streaks(h, dates, today)
  const scheduled = isScheduled(h, today)
  return (
    <Glass className="p-4">
      <div className="flex items-center gap-3">
        <Check done={dates.has(today)} onChange={(v) => void setHabitDone(h.id, today, v)} label={`${dates.has(today) ? 'Undo' : 'Complete'} ${h.title} today`} />
        <button className="min-h-11 min-w-0 flex-1 text-left" onClick={onEdit}>
          <div className="line-clamp-2 font-medium [overflow-wrap:anywhere]">{h.title}</div>
          <div className="text-xs text-ink-dim">{h.schedule === 'daily' ? 'Every day' : h.days.map((d) => WEEKDAY_SHORT[d]).join(' · ') || 'No days'}{!scheduled && ' · rest day'}</div>
        </button>
        <button type="button" onClick={onEdit} aria-label={`Edit ${h.title}`} title="Edit habit"
          className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 md:min-h-10 md:min-w-0 rounded-xl border border-white/15 bg-white/10 px-3 text-xs font-medium text-ink transition hover:bg-white/20 active:scale-95">
          <Pencil size={14} /><span className="hidden sm:inline">Edit</span></button>
        {showStreaks && <div className="text-right text-xs text-ink-dim"><div className="flex items-center justify-end gap-1 text-base font-semibold text-ink"><Flame size={16} className="text-accent" />{s.current}</div>best {s.best}</div>}
      </div>
      {/* Below 375px seven 44px cells do not fit the card, so the week wraps 4 + 3 instead of shrinking the targets. The transparent border keeps the visual gap without shrinking the hit area. */}
      {history && (
        <div className="mt-3 grid grid-cols-4 min-[375px]:grid-cols-7 md:gap-1.5" aria-label="This week">
          {weekOverview(h, dates, today).map(({ date, state }) => (
            <button key={date} title={fmtDate(date, today)} aria-label={`${fmtDate(date, today)}: ${state}`}
              onClick={() => state !== 'off' && void setHabitDone(h.id, date, state !== 'done')}
              className={`grid h-11 place-items-center rounded-lg border-2 border-transparent bg-clip-padding text-[11px] md:h-9 md:border-0 ${state === 'done' ? 'bg-gradient-to-br from-accent to-accent-2 text-[#1a0b1f]' : state === 'missed' ? 'bg-rose-500/20 text-rose-200' : state === 'off' ? 'bg-white/4 text-ink-faint' : 'bg-white/10 text-ink-dim'} ${date === today ? 'ring-1 ring-inset ring-accent' : ''}`}>
              {WEEKDAY_SHORT[new Date(date + 'T00:00').getDay()][0]}
            </button>
          ))}
        </div>
      )}
    </Glass>
  )
}

function HabitEditor({ habit, onClose }: { habit?: HabitRecord; onClose: () => void }) {
  const [title, setTitle] = useState(habit?.title ?? '')
  const [schedule, setSchedule] = useState<'daily' | 'weekdays'>(habit?.schedule ?? 'daily')
  const [days, setDays] = useState<number[]>(habit?.days ?? [1, 2, 3, 4, 5])
  const save = async () => {
    if (!title.trim() || (schedule === 'weekdays' && days.length === 0)) return
    const b = { title: title.trim(), schedule, days: [...days].sort((a, b) => a - b) }
    if (habit) await editHabit(habit.id, b); else await addHabit(b)
    onClose()
  }
  return (
    <Sheet title={habit ? 'Edit habit' : 'New habit'} onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void save() }}>
        <Field label="Habit"><input autoFocus required className={fieldCls} value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
        <Tabs value={schedule} onChange={setSchedule} options={[{ id: 'daily', label: 'Every day' }, { id: 'weekdays', label: 'Selected days' }]} />
        {schedule === 'weekdays' && (
          <div className="grid grid-cols-4 min-[350px]:grid-cols-7 md:gap-1.5">
            {WEEKDAY_SHORT.map((d, i) => (
              <button type="button" key={d} aria-pressed={days.includes(i)} onClick={() => setDays(days.includes(i) ? days.filter((x) => x !== i) : [...days, i])}
                className={`min-h-11 rounded-lg border-2 border-transparent bg-clip-padding text-xs md:min-h-10 md:border-0 ${days.includes(i) ? 'bg-gradient-to-br from-accent to-accent-2 text-[#1a0b1f]' : 'bg-white/10 text-ink-dim'}`}>{d}</button>
            ))}
          </div>
        )}
        {schedule === 'weekdays' && <p className={`text-xs ${days.length ? 'text-ink-dim' : 'text-rose-300'}`} role="status">{days.length ? 'Tap days to turn them on or off. Past check-ins are kept.' : 'Select at least one day.'}</p>}
        <div className="flex gap-2 pt-2">
          {habit && <>
            <Button type="button" onClick={async () => { await archiveHabit(habit.id, true); onClose() }}><Archive size={16} />Archive</Button>
            <Button type="button" aria-label="Delete habit" className="text-rose-300" onClick={async () => { if (await askConfirm('Delete this habit?', { body: 'Its completion history is removed too.' })) { await removeHabit(habit.id); onClose(); notify('Habit deleted') } }}><Trash2 size={16} /></Button>
          </>}
          <Button type="submit" variant="primary" className="ml-auto" disabled={schedule === 'weekdays' && days.length === 0}>Save</Button>
        </div>
      </form>
    </Sheet>
  )
}

function GoalsView() {
  const goals = useGoals()
  const features = useSettings((s) => s.settings.modules.habits.features)
  const [edit, setEdit] = useState<GoalRecord | 'new' | null>(null)
  const [showOld, setShowOld] = useState(false)
  const open = goals.filter((g) => g.status === 'active').sort((a, b) => (a.deadline ?? '9').localeCompare(b.deadline ?? '9'))
  const old = goals.filter((g) => g.status !== 'active')
  return (
    <>
      <div className="mb-3 flex justify-end"><Button variant="primary" onClick={() => setEdit('new')}><Plus size={16} />New goal</Button></div>
      {open.length === 0 && <Glass><EmptyState icon={Target} title="No active goals" hint="Set a goal with a target number or a few milestones and track it here." action={<Button variant="primary" onClick={() => setEdit('new')}><Plus size={16} /> New goal</Button>} /></Glass>}
      <div className="space-y-3">{open.map((g) => <GoalCard key={g.id} g={g} milestones={features.milestones} onEdit={() => setEdit(g)} />)}</div>
      {old.length > 0 && <div className="mt-4"><button className="text-sm text-ink-dim" onClick={() => setShowOld(!showOld)}>{showOld ? 'Hide' : 'Show'} completed & archived ({old.length})</button>
        {showOld && <div className="mt-2 space-y-2">{old.map((g) => <GoalCard key={g.id} g={g} milestones={false} onEdit={() => setEdit(g)} />)}</div>}</div>}
      {edit && <GoalEditor goal={edit === 'new' ? undefined : edit} milestones={features.milestones} onClose={() => setEdit(null)} />}
    </>
  )
}

function GoalCard({ g, milestones, onEdit }: { g: GoalRecord; milestones: boolean; onEdit: () => void }) {
  const p = goalProgress(g)
  const [add, setAdd] = useState('')
  const today = dateKey()
  const late = g.status === 'active' && g.deadline && g.deadline < today
  return (
    <Glass className={`p-4 ${g.status !== 'active' ? 'opacity-70' : ''}`}>
      <button className="flex min-h-11 w-full items-start gap-2 text-left" onClick={onEdit}>
        <Target size={18} className="mt-0.5 shrink-0 text-accent" />
        <div className="min-w-0 flex-1"><div className="line-clamp-2 font-medium [overflow-wrap:anywhere]">{g.title}</div>
          <div className="text-xs text-ink-dim">{g.status !== 'active' ? cap(g.status) : g.deadline ? <span className={late ? 'text-rose-300' : ''}>{late ? 'Overdue · ' : 'Due '}{fmtDate(g.deadline, today)}</span> : 'No deadline'}</div></div>
        <div className="text-lg font-semibold">{Math.round(p * 100)}%</div>
      </button>
      <Progress value={p} className="my-3" />
      {g.target ? (
        <div className="flex items-center gap-2 text-sm">
          <span className="flex-1 text-ink-dim">{g.current} / {g.target} {g.unit}</span>
          {g.status === 'active' && <><Button size="sm" className="px-3" onClick={() => void editGoal(g.id, { current: Math.max(0, g.current - 1) })} aria-label="Decrease progress">−1</Button>
            <Button size="sm" className="px-3" onClick={() => void editGoal(g.id, { current: g.current + 1 })} aria-label="Increase progress">+1</Button></>}
        </div>
      ) : null}
      {milestones && g.milestones.length > 0 && (
        <div className="mt-2 space-y-1.5">{g.milestones.map((m) => (
          <div key={m.id} className="flex items-center gap-2 text-sm"><Check done={m.done} label={m.title}
            onChange={(v) => void editGoal(g.id, { milestones: g.milestones.map((x) => (x.id === m.id ? { ...x, done: v } : x)) })} />
            <span className={m.done ? 'text-ink-faint line-through' : ''}>{m.title}</span></div>))}</div>
      )}
      {milestones && g.status === 'active' && (
        <form className="mt-2" onSubmit={(e) => { e.preventDefault(); if (add.trim()) { void editGoal(g.id, { milestones: [...g.milestones, { id: crypto.randomUUID(), title: add.trim(), done: false }] }); setAdd('') } }}>
          <input className={fieldCls} placeholder="Add milestone" value={add} onChange={(e) => setAdd(e.target.value)} /></form>
      )}
    </Glass>
  )
}
const cap = (s: string) => s[0].toUpperCase() + s.slice(1)

function GoalEditor({ goal, milestones: msOn, onClose }: { goal?: GoalRecord; milestones: boolean; onClose: () => void }) {
  const [title, setTitle] = useState(goal?.title ?? '')
  const [description, setDescription] = useState(goal?.description ?? '')
  const [deadline, setDeadline] = useState(goal?.deadline ?? '')
  const [target, setTarget] = useState(goal?.target?.toString() ?? '')
  const [unit, setUnit] = useState(goal?.unit ?? '')
  const [current, setCurrent] = useState(goal?.current.toString() ?? '0')
  const [ms, setMs] = useState<Milestone[]>(goal?.milestones ?? [])
  const save = async () => {
    if (!title.trim()) return
    const t = parseFloat(target)
    const b = { title: title.trim(), description: description.trim() || undefined, deadline: deadline || undefined,
      target: t > 0 ? t : undefined, unit: unit.trim() || undefined, current: Math.max(0, parseFloat(current) || 0), milestones: ms }
    if (goal) await editGoal(goal.id, b); else await addGoal(b)
    onClose()
  }
  return (
    <Sheet title={goal ? 'Edit goal' : 'New goal'} onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void save() }}>
        <Field label="Goal"><input autoFocus required className={fieldCls} value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
        <Field label="Description (optional)"><textarea rows={2} className={fieldCls + ' py-2'} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
        <div className="grid grid-cols-3 gap-3">
          <Field label="Target"><input type="number" min="0" step="any" className={fieldCls} value={target} onChange={(e) => setTarget(e.target.value)} /></Field>
          <Field label="Unit"><input className={fieldCls} placeholder="books, km…" value={unit} onChange={(e) => setUnit(e.target.value)} /></Field>
          <Field label="Progress"><input type="number" min="0" step="any" className={fieldCls} value={current} onChange={(e) => setCurrent(e.target.value)} /></Field>
        </div>
        <Field label="Deadline (optional)"><input type="date" className={fieldCls} value={deadline} onChange={(e) => setDeadline(e.target.value)} /></Field>
        {msOn && ms.length > 0 && <div className="space-y-1">{ms.map((m) => <div key={m.id} className="flex items-center gap-2 text-sm"><span className="flex-1">{m.title}</span>
          <button type="button" aria-label={`Remove milestone ${m.title}`} onClick={() => setMs(ms.filter((x) => x.id !== m.id))}><Trash2 size={15} className="text-ink-faint" /></button></div>)}</div>}
        <div className="flex flex-wrap gap-2 pt-2">
          {goal && <>
            {goal.status === 'active'
              ? <><Button type="button" onClick={async () => { await editGoal(goal.id, { status: 'completed' }); onClose() }}>Mark complete</Button>
                <Button type="button" onClick={async () => { await editGoal(goal.id, { status: 'archived' }); onClose() }}><Archive size={16} />Archive</Button></>
              : <Button type="button" onClick={async () => { await editGoal(goal.id, { status: 'active' }); onClose() }}>Reopen</Button>}
            <Button type="button" className="text-rose-300" aria-label="Delete goal" onClick={async () => { if (await askConfirm('Delete this goal?')) { await removeGoal(goal.id); onClose(); notify('Goal deleted') } }}><Trash2 size={16} /></Button>
          </>}
          <Button type="submit" variant="primary" className="ml-auto">Save</Button>
        </div>
      </form>
    </Sheet>
  )
}
