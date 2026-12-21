import { Link } from 'react-router-dom'
import { MODULES } from '../modules/registry'
import { useSettings } from '../stores/settings'
import { Glass, PageHeader } from '../design/ui'

export function ModulesPage() {
  const settings = useSettings((s) => s.settings)
  const list = MODULES.filter((m) => settings.modules[m.id].enabled)
  return (
    <>
      <PageHeader title="Modules" subtitle={`${list.length} enabled`} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">
        {list.map((m) => (
          <Link key={m.id} to={`/m/${m.id}`}>
            <Glass className="flex h-full flex-col gap-2 p-4 transition active:scale-95">
              <m.icon className="text-accent" size={24} />
              <div className="font-medium">{m.name}</div>
              <div className="text-xs text-ink-dim">{m.tagline}</div>
            </Glass>
          </Link>
        ))}
      </div>
    </>
  )
}
