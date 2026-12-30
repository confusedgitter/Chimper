import { useMemo, useState } from 'react'
import ReactGridLayout, { useContainerWidth } from 'react-grid-layout'
import 'react-grid-layout/css/styles.css'
import 'react-resizable/css/styles.css'
import { Link } from 'react-router-dom'
import { EyeOff, Pencil, Check, RotateCcw, Settings, X, CalendarCheck, Flame, Wallet, Timer, FolderKanban } from 'lucide-react'
import { MODULE_MAP } from '../modules/registry'
import { useSettings } from '../stores/settings'
import { useIsMobile } from '../lib/useIsMobile'
import { Button, EmptyState, Glass, PageHeader } from '../design/ui'
import { useFinanceTransactions, useHabits, useProjects, useSessions, useTasks } from '../stores/live'
import { writeFlag } from '../stores/settings'
import { hasWidget, widgetBody } from './widgetMap'
import { GRID, mergeLayout, resolveLayout, visibleWidgets } from './layout'

const greeting = (h: number) => (h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening')

export function Dashboard() {
  const mode = useIsMobile() ? 'mobile' : 'desktop'
  const { settings, layouts, setLayout, resetLayout, setWidget } = useSettings()
  const [editing, setEditing] = useState(false)
  const [now] = useState(() => new Date())
  // Measure the real container before the grid first renders; the hook's default assumes a 1280px container.
  const { width, containerRef, mounted } = useContainerWidth({ measureBeforeMount: true })
  const visible = useMemo(() => visibleWidgets(settings), [settings])
  const layout = useMemo(() => resolveLayout(layouts[mode], visible, mode), [layouts, visible, mode])
  const g = GRID[mode]

  const commit = (items: readonly import('react-grid-layout').LayoutItem[]) => setLayout(mode, mergeLayout(layouts[mode], items))

  return (
    <div className={editing ? 'edit-mode' : ''}>
      <PageHeader
        title={greeting(now.getHours())}
        subtitle={now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}
        actions={editing ? (
          <>
            <Button onClick={() => resetLayout(mode)}><RotateCcw size={16} /><span className="hidden sm:inline">Restore default</span></Button>
            <Button variant="primary" onClick={() => setEditing(false)}><Check size={16} /> Done</Button>
          </>
        ) : <Button aria-label="Customise dashboard" onClick={() => setEditing(true)}><Pencil size={16} /><span className="hidden min-[400px]:inline">Customise</span></Button>}
      />
      {!editing && <GettingStarted />}
      <div ref={containerRef}>
        {visible.length === 0 ? (
          <Glass><EmptyState icon={Settings} title="Your dashboard is empty" hint="Turn on a module or a widget and it will appear here."
            action={<Link to="/settings"><Button variant="primary"><Settings size={16} /> Open settings</Button></Link>} /></Glass>
        ) : mounted && (
          <ReactGridLayout
            layout={layout}
            width={width}
            gridConfig={{ cols: g.cols, rowHeight: g.rowHeight, margin: g.margin, containerPadding: [0, 0] }}
            dragConfig={{ enabled: editing }}
            resizeConfig={{ enabled: editing }}
            onDragStop={(l) => commit(l)}
            onResizeStop={(l) => commit(l)}
          >
            {visible.map(({ key, moduleId, def }) => {
              const m = MODULE_MAP[moduleId]
              return (
                <div key={key}>
                  <Glass className="relative flex h-full flex-col overflow-hidden p-3 md:p-4">
                    <div className="mb-2 flex items-center gap-2 text-xs font-medium tracking-wide text-ink-dim">
                      <m.icon size={16} className="text-accent" /><span className="truncate">{def.title}</span>
                    </div>
                    <div className={`flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto ${editing ? 'pointer-events-none' : ''}`}>{hasWidget(key) && widgetBody(key)}</div>
                    {editing && (
                      <button aria-label={`Hide ${def.title}`} onClick={() => setWidget(moduleId, def.id, false)}
                        className="absolute top-1 right-1 grid size-11 place-items-center md:top-2 md:right-2 md:size-8 rounded-full bg-black/30 text-ink-dim hover:text-ink">
                        <EyeOff size={15} />
                      </button>
                    )}
                  </Glass>
                </div>
              )
            })}
          </ReactGridLayout>
        )}
      </div>
    </div>
  )
}

const GS_KEY = 'chimper:gs-dismissed'
const dismissed = () => { try { return localStorage.getItem(GS_KEY) === '1' } catch { return true } }

/** Shown only while the user has no data yet; points at the first useful action of each enabled module. */
function GettingStarted() {
  const enabled = useSettings((s) => s.settings.modules)
  const tasks = useTasks(), habits = useHabits(), txs = useFinanceTransactions(), sessions = useSessions(), projects = useProjects()
  const [hidden, setHidden] = useState(dismissed)
  const empty = [tasks, habits, txs, sessions, projects].every((l) => l.length === 0)
  const steps = [
    { id: 'planner', to: '/m/planner', icon: CalendarCheck, label: 'Plan today', hint: 'Add your first task' },
    { id: 'habits', to: '/m/habits', icon: Flame, label: 'Build a habit', hint: 'Start a streak' },
    { id: 'finance', to: '/m/finance', icon: Wallet, label: 'Track spending', hint: 'Log a transaction' },
    { id: 'study', to: '/m/study', icon: Timer, label: 'Focus', hint: 'Start a session' },
    { id: 'projects', to: '/m/projects', icon: FolderKanban, label: 'Start a project', hint: 'Add milestones' },
  ].filter((s) => enabled[s.id as keyof typeof enabled]?.enabled)
  if (hidden || !empty || steps.length === 0) return null
  return (
    <Glass className="anim-rise mb-4 p-4 md:p-5">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div><h2 className="font-display text-xl">Make it yours</h2><p className="text-sm text-ink-dim">Your dashboard fills in as you use Chimper. Start with one thing.</p></div>
        <button aria-label="Dismiss getting started" onClick={() => { writeFlag(GS_KEY); setHidden(true) }} className="grid size-11 shrink-0 place-items-center rounded-full text-ink-dim hover:bg-white/10 md:size-9"><X size={16} aria-hidden /></button>
      </div>
      <div className="grid grid-cols-1 gap-2 min-[480px]:[grid-template-columns:repeat(auto-fit,minmax(12rem,1fr))]">
        {steps.map(({ id, to, icon: Icon, label, hint }) => (
          <Link key={id} to={to} className="flex min-h-14 items-center gap-3 rounded-2xl border border-white/10 bg-white/6 px-3 py-2 transition hover:border-accent/50 hover:bg-white/12 active:scale-[0.98]">
            <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-accent/30 to-accent-2/25 text-accent"><Icon size={18} aria-hidden /></span>
            <span className="min-w-0"><span className="block truncate text-sm font-medium">{label}</span><span className="block truncate text-xs text-ink-dim">{hint}</span></span>
          </Link>
        ))}
      </div>
    </Glass>
  )
}
