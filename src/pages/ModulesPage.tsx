import { Link } from 'react-router-dom'
import { MODULES } from '../modules/registry'
import { useSettings } from '../stores/settings'
import { Glass, PageHeader } from '../design/ui'

export function ModulesPage() {
  const settings = useSettings((s) => s.settings)
  const list = MODULES.filter((m) => m.ready && settings.modules[m.id].enabled)
  const off = MODULES.filter((m) => m.ready && !settings.modules[m.id].enabled)
  const soon = MODULES.filter((m) => !m.ready)
  return (
    <>
      <PageHeader title="Modules" subtitle={`${list.length} in use`} />
      <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
        {list.map((m) => (
          <Link key={m.id} to={`/m/${m.id}`}>
            <Glass className="flex h-full flex-col gap-2 p-4 active:scale-[0.98]">
              <span className="grid size-10 place-items-center rounded-xl bg-gradient-to-br from-accent/30 to-accent-2/25 text-accent"><m.icon size={22} aria-hidden /></span>
              <div className="font-medium">{m.name}</div>
              <div className="text-xs text-ink-dim">{m.tagline}</div>
            </Glass>
          </Link>
        ))}
      </div>
      {off.length > 0 && <>
        <h2 className="eyebrow mt-8 mb-3">Turned off</h2>
        <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
          {off.map((m) => (
            <Link key={m.id} to="/settings" aria-label={`${m.name} is off. Open settings to turn it on`}>
              <Glass className="flex h-full flex-col gap-2 p-4 opacity-60"><m.icon size={22} className="text-ink-dim" aria-hidden /><div className="font-medium">{m.name}</div><div className="text-xs text-ink-dim">Off. Your data is kept. Tap to turn on.</div></Glass>
            </Link>
          ))}
        </div></>}
      {soon.length > 0 && <>
        <h2 className="eyebrow mt-8 mb-3">Coming soon</h2>
        <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
          {soon.map((m) => (
            <Glass key={m.id} className="flex h-full flex-col gap-2 p-4 opacity-55"><m.icon size={22} className="text-ink-dim" aria-hidden /><div className="font-medium">{m.name}</div><div className="text-xs text-ink-dim">{m.tagline}</div></Glass>
          ))}
        </div></>}
    </>
  )
}
