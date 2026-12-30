import { useMemo, useState } from 'react'
import { Timer, Pause, Play, Square, Trash2, X } from 'lucide-react'
import { Button, EmptyState, Field, Glass, PageHeader, fieldCls } from '../../design/ui'
import type { FocusKind } from '../../db/schema'
import { discardFocus, finishFocus, pauseFocus, removeSession, resumeFocus, startFocus } from '../../db/productivityRepo'
import { useActiveFocus, useSessions, useTasks } from '../../stores/live'
import { dateKey, fmtDuration, fmtDate, WEEKDAY_SHORT, parseKey } from '../../lib/dates'
import { elapsedMs, totalSec, weekTotals } from './logic'
import { clock, useNow } from './useNow'
import { isDoneOn, occursOn, topLevel } from '../planner/logic'
import { askConfirm, notify } from '../../stores/feedback'

const KINDS: FocusKind[] = ['study', 'work', 'personal']
const cap = (s: string) => s[0].toUpperCase() + s.slice(1)
export function FocusControls({ compact }: { compact?: boolean }) {
  const active = useActiveFocus()
  const tasks = useTasks()
  const sessions = useSessions()
  const [kind, setKind] = useState<FocusKind>('study')
  const [subject, setSubject] = useState('')
  const [taskId, setTaskId] = useState('')
  const [completeTask, setCompleteTask] = useState(false)
  const now = useNow(!!active?.resumedAt)
  const today = dateKey()
  const candidates = useMemo(() => topLevel(tasks).filter((t) => (t.recurrence ? occursOn(t, today) : t.status === 'pending') && !isDoneOn(t, today)), [tasks, today])
  const linked = active?.taskId ? tasks.find((t) => t.id === active.taskId) : undefined
  const subjects = useMemo(() => [...new Set(sessions.map((s) => s.subject).filter(Boolean))].slice(-8) as string[], [sessions])

  if (active) {
    const running = !!active.resumedAt
    return (
      <div className="text-center">
        <div className="text-xs text-ink-dim">{cap(active.kind)}{active.subject ? ` · ${active.subject}` : ''}{linked ? ` · task: ${linked.title}` : ''}</div>
        <div className={`my-2 font-mono ${compact ? 'text-4xl' : 'text-6xl'} font-semibold tabular-nums ${running ? '' : 'opacity-60'}`} aria-live="off">{clock(elapsedMs(active, now))}</div>
        <div className="flex flex-wrap justify-center gap-2">
          {running ? <Button onClick={() => void pauseFocus()}><Pause size={16} />Pause</Button> : <Button variant="primary" onClick={() => void resumeFocus()}><Play size={16} />Resume</Button>}
          <Button variant="primary" onClick={() => void finishFocus({ completeTask: !!linked && completeTask })}><Square size={16} />Finish</Button>
          <Button aria-label="Discard session" onClick={async () => { if (elapsedMs(active, Date.now()) < 60_000 || await askConfirm('Discard this session?', { body: 'The time tracked so far will not be saved.', confirmLabel: 'Discard' })) { await discardFocus(); notify('Session discarded') } }}><X size={16} /></Button>
        </div>
        {linked && <label className="mt-3 inline-flex min-h-11 items-center gap-2 text-sm text-ink-dim md:min-h-0"><input type="checkbox" className="size-5 md:size-auto" checked={completeTask} onChange={(e) => setCompleteTask(e.target.checked)} /> Mark task done when finished</label>}
      </div>
    )
  }
  return (
    <form className={compact ? 'space-y-2' : 'space-y-3'} onSubmit={(e) => { e.preventDefault(); void startFocus({ kind, subject: subject.trim() || undefined, taskId: taskId || undefined }) }}>
      {compact && (
        <select aria-label="Focus type" className={`${fieldCls} md:hidden`} value={kind} onChange={(e) => setKind(e.target.value as FocusKind)}>
          {KINDS.map((k) => <option key={k} value={k}>{cap(k)}</option>)}
        </select>
      )}
      <div className={`gap-1 rounded-2xl bg-white/6 p-1 ${compact ? 'hidden md:flex' : 'flex'}`}>{KINDS.map((k) => (
        <button type="button" key={k} aria-pressed={kind === k} onClick={() => setKind(k)} className={`min-h-11 flex-1 rounded-xl text-sm md:min-h-9 ${kind === k ? 'bg-white/15 font-medium' : 'text-ink-dim'}`}>{cap(k)}</button>))}</div>
      {!compact && <Field label="Subject or topic (optional)"><input className={fieldCls} list="subjects" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="e.g. Linear algebra" />
        <datalist id="subjects">{subjects.map((s) => <option key={s} value={s} />)}</datalist></Field>}
      <select aria-label="Planner task" className={fieldCls} value={taskId} onChange={(e) => { setTaskId(e.target.value); const t = tasks.find((x) => x.id === e.target.value); if (t) { setSubject(subject || t.title); if (t.context !== 'general') setKind(t.context) } }}>
        <option value="">No linked task</option>{candidates.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
      </select>
      <Button type="submit" variant="primary" className="w-full"><Play size={16} />Start focus</Button>
    </form>
  )
}
export function StudyPage() {
  const sessions = useSessions()
  const tasks = useTasks()
  const today = dateKey()
  const week = weekTotals(sessions, today)
  const max = Math.max(1, ...week.map((d) => d.sec))
  const recent = [...sessions].sort((a, b) => b.startedAt - a.startedAt).slice(0, 12)
  const byKind = KINDS.map((k) => ({ k, sec: sessions.filter((s) => s.kind === k && week.some((d) => d.date === s.date)).reduce((n, s) => n + s.durationSec, 0) }))
  return (
    <>
      <PageHeader title="Study & Work" subtitle={`${fmtDuration(totalSec(sessions, today))} focused today`} />
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <Glass className="p-5"><FocusControls /></Glass>
        <Glass className="p-5">
          <h2 className="mb-3 text-sm text-ink-dim">This week · {fmtDuration(week.reduce((n, d) => n + d.sec, 0))}</h2>
          <div className="flex h-28 items-end gap-2">{week.map((d) => (
            <div key={d.date} className="flex h-full flex-1 flex-col items-center justify-end gap-1" title={`${fmtDate(d.date, today)}: ${fmtDuration(d.sec)}`}>
              <div className={`w-full rounded-t-lg bg-gradient-to-t from-accent to-accent-2 ${d.date === today ? '' : 'opacity-60'}`} style={{ height: d.sec ? `${Math.max(4, (d.sec / max) * 80)}%` : 2 }} />
              <span className="text-[11px] text-ink-dim">{WEEKDAY_SHORT[parseKey(d.date).getDay()][0]}</span></div>))}</div>
          <div className="mt-3 flex gap-3 text-xs text-ink-dim">{byKind.map((b) => <span key={b.k}>{cap(b.k)} {fmtDuration(b.sec)}</span>)}</div>
        </Glass>
      </div>
      <Glass className="mt-3 p-3">
        <h2 className="mb-1 px-1 text-sm text-ink-dim">Recent sessions</h2>
        {recent.length === 0 && <EmptyState icon={Timer} compact title="No sessions yet" hint="Start a focus session above and it will be logged here." />}
        <div className="divide-y divide-white/8">{recent.map((s) => (
          <div key={s.id} className="flex items-center gap-3 px-1 py-2.5 text-sm">
            <div className="min-w-0 flex-1"><div className="truncate">{s.subject || cap(s.kind)}</div>
              <div className="text-xs text-ink-dim [overflow-wrap:anywhere]">{cap(s.kind)} · {fmtDate(s.date, today)}{s.taskId && ` · ${tasks.find((t) => t.id === s.taskId)?.title ?? 'task'}`}</div></div>
            <span className="font-medium">{fmtDuration(s.durationSec)}</span>
            <button aria-label="Delete session" className="grid size-11 shrink-0 place-items-center text-ink-faint md:size-auto" onClick={() => void removeSession(s.id)}><Trash2 size={15} /></button>
          </div>))}</div>
      </Glass>
    </>
  )
}
