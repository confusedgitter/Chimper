import { useMemo, useState } from 'react'
import ReactGridLayout, { useContainerWidth } from 'react-grid-layout'
import 'react-grid-layout/css/styles.css'
import 'react-resizable/css/styles.css'
import { Link } from 'react-router-dom'
import { EyeOff, Pencil, Check, RotateCcw, Settings } from 'lucide-react'
import { MODULE_MAP } from '../modules/registry'
import { useSettings } from '../stores/settings'
import { useIsMobile } from '../lib/useIsMobile'
import { Button, Glass, PageHeader } from '../design/ui'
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
        ) : <Button onClick={() => setEditing(true)}><Pencil size={16} /> Customise</Button>}
      />
      <div ref={containerRef}>
        {visible.length === 0 ? (
          <Glass className="p-8 text-center">
            <p className="mb-3 text-ink-dim">No widgets are visible. Enable a module or turn on a widget in Settings.</p>
            <Link to="/settings"><Button variant="primary"><Settings size={16} /> Open settings</Button></Link>
          </Glass>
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
                    <div className="mb-2 flex items-center gap-2 text-sm text-ink-dim">
                      <m.icon size={16} className="text-accent" /><span className="truncate">{def.title}</span>
                    </div>
                    {hasWidget(key) ? <div className={`flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto ${editing ? 'pointer-events-none' : ''}`}>{widgetBody(key)}</div> : (
                      <Link to={`/m/${moduleId}`} className="mt-auto text-xs text-ink-faint hover:text-ink">
                        <div className="mb-1 text-3xl font-semibold text-ink">—</div>{m.name} · coming soon
                      </Link>)}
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
