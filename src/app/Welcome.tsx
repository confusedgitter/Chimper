import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, Check, CloudOff, LayoutGrid, Sparkles } from 'lucide-react'
import { MODULES } from '../modules/registry'
import { ACCENTS, useSettings, type Accent } from '../stores/settings'
import { Button, Toggle } from '../design/ui'

const STEPS = 3

/** First-launch walkthrough: what Chimper is, which modules to use, and a look. Everything it sets can be changed later in Settings. */
export function Welcome() {
  const show = useSettings((s) => s.showWelcome)
  const { settings, patchModule, setAccent, finishWelcome } = useSettings()
  const [step, setStep] = useState(0)
  if (!show) return null
  const ready = MODULES.filter((m) => m.ready)
  const soon = MODULES.filter((m) => !m.ready)
  const last = step === STEPS - 1

  return (
    <div className="bg-aurora anim-fade fixed inset-0 z-[80] overflow-y-auto" role="dialog" aria-modal="true" aria-label="Welcome to Chimper">
      <div className="pt-safe pb-safe mx-auto flex min-h-full max-w-xl flex-col px-5 py-8 md:justify-center">
        <div key={step} className="anim-rise">
          {step === 0 && (
            <>
              <img src="/favicon.svg" alt="" className="mb-6 size-16 rounded-2xl shadow-lg" />
              <p className="eyebrow mb-2">Your life. Your system. Your rules.</p>
              <h1 className="font-display mb-4 text-4xl leading-tight md:text-5xl">Welcome to Chimper</h1>
              <p className="mb-6 text-ink-dim">One calm place for your tasks, habits, money, focus and projects. Everything below takes less than a minute, and you can change all of it later.</p>
              <ul className="space-y-3">
                {[
                  { i: CloudOff, t: 'Yours, on this device', d: 'Your data is saved here first, so Chimper works offline. Sign in from Settings only if you want it on more devices.' },
                  { i: LayoutGrid, t: 'Built around you', d: 'Turn modules on or off and rearrange the dashboard. Turning a module off never deletes its data.' },
                  { i: Sparkles, t: 'Today at a glance', d: 'Your dashboard brings tasks, habits, focus time, projects and spending together on one calm screen.' },
                ].map(({ i: Icon, t, d }) => (
                  <li key={t} className="glass flex gap-3 rounded-2xl p-4">
                    <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-accent/30 to-accent-2/25 text-accent"><Icon size={20} aria-hidden /></span>
                    <div><div className="font-medium">{t}</div><div className="text-sm text-ink-dim">{d}</div></div>
                  </li>
                ))}
              </ul>
            </>
          )}
          {step === 1 && (
            <>
              <p className="eyebrow mb-2">Step 2 of {STEPS}</p>
              <h1 className="font-display mb-2 text-3xl md:text-4xl">What do you want to use?</h1>
              <p className="mb-5 text-sm text-ink-dim">Pick the modules you want on your dashboard and in the menu.</p>
              <div className="glass divide-y divide-white/8 rounded-3xl px-4">
                {ready.map((m) => (
                  <div key={m.id} className="flex items-center gap-3 py-3">
                    <m.icon size={22} className="shrink-0 text-accent" aria-hidden />
                    <div className="min-w-0 flex-1"><div className="truncate font-medium">{m.name}</div><div className="truncate text-xs text-ink-dim">{m.tagline}</div></div>
                    <Toggle label={`Use ${m.name}`} checked={settings.modules[m.id].enabled} onChange={(v) => patchModule(m.id, { enabled: v })} />
                  </div>
                ))}
              </div>
              <p className="mt-4 text-xs text-ink-faint">Coming soon: {soon.map((m) => m.name).join(', ')}.</p>
            </>
          )}
          {step === 2 && (
            <>
              <p className="eyebrow mb-2">Step 3 of {STEPS}</p>
              <h1 className="font-display mb-2 text-3xl md:text-4xl">Pick your colour</h1>
              <p className="mb-5 text-sm text-ink-dim">Chimper stays plum and glass. Your accent colours the highlights.</p>
              <div className="grid grid-cols-2 gap-3">
                {(Object.keys(ACCENTS) as Accent[]).map((a) => (
                  <button key={a} aria-pressed={settings.accent === a} onClick={() => setAccent(a)}
                    className={`glass flex min-h-14 items-center gap-3 rounded-2xl p-3 text-left transition ${settings.accent === a ? 'ring-2 ring-white/60' : 'opacity-80 hover:opacity-100'}`}>
                    <span className="size-8 rounded-full" style={{ background: `linear-gradient(135deg, ${ACCENTS[a].swatch}, color-mix(in oklab, ${ACCENTS[a].swatch} 50%, #7c3aed))` }} /><span className="flex-1">{ACCENTS[a].label}</span>{settings.accent === a && <Check size={18} className="text-accent" aria-hidden />}
                  </button>
                ))}
              </div>
              <p className="mt-5 text-sm text-ink-dim">Want your data on your phone and laptop? Sign in any time from <Link to="/settings" onClick={finishWelcome} className="text-accent underline underline-offset-2">Settings</Link>.</p>
            </>
          )}
        </div>

        <div className="mt-8 flex items-center justify-between gap-3">
          <div className="flex gap-1.5" aria-hidden>{Array.from({ length: STEPS }, (_, i) => <span key={i} className={`h-1.5 rounded-full transition-all ${i === step ? 'w-6 bg-accent' : 'w-1.5 bg-white/25'}`} />)}</div>
          <div className="flex gap-2">
            {!last && <Button onClick={finishWelcome}>Skip</Button>}
            {step > 0 && <Button onClick={() => setStep(step - 1)}>Back</Button>}
            <Button variant="primary" onClick={() => (last ? finishWelcome() : setStep(step + 1))}>{last ? 'Open my dashboard' : 'Continue'}<ArrowRight size={16} aria-hidden /></Button>
          </div>
        </div>
      </div>
    </div>
  )
}
