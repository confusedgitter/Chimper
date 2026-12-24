import { NavLink, Outlet } from 'react-router-dom'
import { LayoutDashboard, Settings, Grid2x2, type LucideIcon } from 'lucide-react'
import { MODULES } from '../modules/registry'
import { useSettings } from '../stores/settings'
import { StorageBanner } from './StorageBanner'
import { SyncBadge } from './SyncBadge'

const linkCls = ({ isActive }: { isActive: boolean }) =>
  `flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition ${isActive ? 'bg-white/12 text-ink shadow-inner' : 'text-ink-dim hover:bg-white/8 hover:text-ink'}`

const tabCls = ({ isActive }: { isActive: boolean }) =>
  `flex min-w-0 flex-1 flex-col items-center gap-0.5 py-2 text-[11px] ${isActive ? 'text-accent' : 'text-ink-dim'}`
function Tab({ to, icon: Icon, label, end }: { to: string; icon: LucideIcon; label: string; end?: boolean }) {
  return <NavLink to={to} end={end} className={tabCls}><Icon size={22} /><span className="max-w-full truncate">{label}</span></NavLink>
}

function useNavModules() {
  const settings = useSettings((s) => s.settings)
  return MODULES.filter((m) => settings.modules[m.id].enabled && settings.modules[m.id].navVisible)
}

export function Shell() {
  const navModules = useNavModules()
  return (
    <div className="bg-aurora flex h-full">
      <aside className="hidden w-64 shrink-0 flex-col gap-1 border-r border-white/10 bg-black/10 p-4 md:flex">
        <div className="mb-4 flex items-center gap-2 px-2">
          <img src="/favicon.svg" alt="" className="size-8 rounded-lg" />
          <div><div className="text-lg leading-none font-semibold">Chimper</div><div className="text-[11px] text-ink-faint">Your life. Your rules.</div></div>
        </div>
        <NavLink to="/" end className={linkCls}><LayoutDashboard size={18} /> Dashboard</NavLink>
        <div className="mt-3 mb-1 px-3 text-[11px] tracking-wider text-ink-faint uppercase">Modules</div>
        <nav className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto">
          {navModules.map((m) => <NavLink key={m.id} to={`/m/${m.id}`} className={linkCls}><m.icon size={18} /> <span className="truncate">{m.name}</span></NavLink>)}
        </nav>
        <SyncBadge />
        <NavLink to="/settings" className={linkCls}><Settings size={18} /> Settings</NavLink>
      </aside>

      <main data-scroll-root className="pt-[env(safe-area-inset-top)] min-w-0 flex-1 overflow-x-hidden overflow-y-auto pb-24 md:pb-0">
        <div className="mx-auto max-w-[1400px] p-4 md:p-8"><StorageBanner /><Outlet /></div>
      </main>

      <nav className="pb-safe glass fixed inset-x-0 bottom-0 z-20 flex rounded-t-3xl md:hidden">
        <Tab to="/" end icon={LayoutDashboard} label="Home" />
        {navModules.slice(0, 2).map((m) => <Tab key={m.id} to={`/m/${m.id}`} icon={m.icon} label={m.name.split(' ')[0]} />)}
        <Tab to="/modules" icon={Grid2x2} label="Modules" />
        <Tab to="/settings" icon={Settings} label="Settings" />
      </nav>
    </div>
  )
}
