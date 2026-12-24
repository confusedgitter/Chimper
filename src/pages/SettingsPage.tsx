import { useState } from 'react'
import { ChevronDown, RotateCcw } from 'lucide-react'
import { MODULES } from '../modules/registry'
import { ACCENTS, useSettings, type Accent } from '../stores/settings'
import { AccountPanel } from '../app/AccountPanel'
import { DataPanel } from '../app/DataPanel'
import { Button, Glass, PageHeader, Toggle } from '../design/ui'

const Row = ({ label, checked, onChange, disabled }: { label: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) => (
  <div className="flex min-h-11 items-center justify-between gap-3"><span className="text-sm">{label}</span><Toggle label={label} checked={checked} onChange={onChange} disabled={disabled} /></div>
)

export function SettingsPage() {
  const { settings, setAccent, patchModule, setFeature, setWidget, resetModule, resetLayout } = useSettings()
  const [open, setOpen] = useState<string | null>(null)

  return (
    <>
      <PageHeader title="Settings" subtitle="Everything is saved on this device automatically" />

      <AccountPanel />
      <DataPanel />

      <h2 className="mb-2 text-sm text-ink-dim">Accent colour</h2>
      <Glass className="mb-6 flex flex-wrap gap-3 p-4">
        {(Object.keys(ACCENTS) as Accent[]).map((a) => (
          <button key={a} aria-label={ACCENTS[a].label} aria-pressed={settings.accent === a} onClick={() => setAccent(a)}
            className={`flex min-h-11 items-center gap-2 rounded-full px-3 py-2 text-sm ${settings.accent === a ? 'bg-white/20' : 'bg-white/5'}`}>
            <span className="size-4 rounded-full" style={{ background: ACCENTS[a].swatch }} />{ACCENTS[a].label}
          </button>
        ))}
      </Glass>

      <h2 className="mb-2 text-sm text-ink-dim">Dashboard layout</h2>
      <Glass className="mb-6 flex flex-wrap gap-2 p-4">
        <Button onClick={() => resetLayout('desktop')}><RotateCcw size={16} /> Restore desktop layout</Button>
        <Button onClick={() => resetLayout('mobile')}><RotateCcw size={16} /> Restore mobile layout</Button>
      </Glass>

      <h2 className="mb-2 text-sm text-ink-dim">Modules</h2>
      <div className="flex flex-col gap-3">
        {MODULES.map((m) => {
          const ms = settings.modules[m.id]
          const isOpen = open === m.id
          return (
            <Glass key={m.id} className="p-4">
              <div className="flex items-center gap-3">
                <m.icon className="shrink-0 text-accent" size={22} />
                <button className="min-h-11 min-w-0 flex-1 text-left" onClick={() => setOpen(isOpen ? null : m.id)} aria-expanded={isOpen}>
                  <div className="truncate font-medium">{m.name}</div>
                  <div className="truncate text-xs text-ink-dim">{m.tagline}</div>
                </button>
                <Toggle label={`${m.name} enabled`} checked={ms.enabled} onChange={(v) => patchModule(m.id, { enabled: v })} />
                <button aria-label="Expand" className="-m-3 grid size-11 shrink-0 place-items-center" onClick={() => setOpen(isOpen ? null : m.id)}><ChevronDown className={`transition ${isOpen ? 'rotate-180' : ''}`} size={18} /></button>
              </div>
              {isOpen && (
                <div className="mt-3 border-t border-white/10 pt-3">
                  {!ms.enabled && <p className="mb-2 text-xs text-ink-dim">Disabled. Your data is kept.</p>}
                  <Row label="Show in navigation" checked={ms.navVisible} onChange={(v) => patchModule(m.id, { navVisible: v })} disabled={!ms.enabled} />
                  <h3 className="mt-3 mb-1 text-xs tracking-wider text-ink-faint uppercase">Features</h3>
                  {m.features.map((f) => <Row key={f.id} label={f.label} checked={ms.features[f.id]} onChange={(v) => setFeature(m.id, f.id, v)} disabled={!ms.enabled} />)}
                  <h3 className="mt-3 mb-1 text-xs tracking-wider text-ink-faint uppercase">Dashboard widgets</h3>
                  {m.widgets.map((w) => <Row key={w.id} label={w.title} checked={ms.widgets[w.id]} onChange={(v) => setWidget(m.id, w.id, v)} disabled={!ms.enabled} />)}
                  <Button className="mt-3" onClick={() => resetModule(m.id)}><RotateCcw size={16} /> Reset module settings</Button>
                </div>
              )}
            </Glass>
          )
        })}
      </div>
    </>
  )
}
