import { Link, useParams } from 'react-router-dom'
import { MODULE_MAP, type ModuleId } from '../modules/registry'
import { useSettings } from '../stores/settings'
import { PlannerPage } from '../modules/planner/PlannerPage'
import { HabitsPage } from '../modules/habits/HabitsPage'
import { ProjectsPage } from '../modules/projects/ProjectsPage'
import { FinancePage } from '../modules/finance/FinancePage'
import { StudyPage } from '../modules/study/StudyPage'
import { Button, Glass, PageHeader } from '../design/ui'

const SCREENS: Partial<Record<ModuleId, () => React.JSX.Element>> = { planner: PlannerPage, habits: HabitsPage, study: StudyPage, projects: ProjectsPage, finance: FinancePage }

export function ModulePage() {
  const { id } = useParams()
  const m = MODULE_MAP[id as ModuleId]
  const ms = useSettings((s) => s.settings.modules[id as ModuleId])
  if (!m) return <PageHeader title="Module not found" />
  const Screen = ms.enabled ? SCREENS[m.id] : undefined
  if (Screen) return <Screen />
  return (
    <>
      <PageHeader title={m.name} subtitle={m.tagline} />
      {!ms.enabled ? (
        <Glass className="p-6">
          <p className="mb-3 text-ink-dim">This module is turned off. Your data is kept and returns when you turn it back on.</p>
          <Link to="/settings"><Button variant="primary">Open settings</Button></Link>
        </Glass>
      ) : (
        <Glass className="p-6">
          <m.icon size={32} className="mb-3 text-accent" />
          <p className="mb-4 text-ink-dim">This module is registered and ready. Its screens arrive in a later batch.</p>
          <div className="flex flex-wrap gap-2">
            {m.features.filter((f) => ms.features[f.id]).map((f) => <span key={f.id} className="rounded-full bg-white/10 px-3 py-1 text-xs">{f.label}</span>)}
          </div>
        </Glass>
      )}
    </>
  )
}
