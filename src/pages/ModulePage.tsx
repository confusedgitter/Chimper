import { LifePage } from '../modules/life/LifePage'
import { Link, useParams } from 'react-router-dom'
import { MODULE_MAP, type ModuleId } from '../modules/registry'
import { useSettings } from '../stores/settings'
import { PlannerPage } from '../modules/planner/PlannerPage'
import { HabitsPage } from '../modules/habits/HabitsPage'
import { ProjectsPage } from '../modules/projects/ProjectsPage'
import { FinancePage } from '../modules/finance/FinancePage'
import { StudyPage } from '../modules/study/StudyPage'
import { Hourglass, PowerOff, SearchX } from 'lucide-react'
import { Button, EmptyState, Glass, PageHeader } from '../design/ui'

const SCREENS: Partial<Record<ModuleId, () => React.JSX.Element>> = { fitness: () => <LifePage id='fitness' />, sleep: () => <LifePage id='sleep' />, supplements: () => <LifePage id='supplements' />, journal: () => <LifePage id='journal' />, reading: () => <LifePage id='reading' />, travel: () => <LifePage id='travel' />, planner: PlannerPage, habits: HabitsPage, study: StudyPage, projects: ProjectsPage, finance: FinancePage }

export function ModulePage() {
  const { id } = useParams()
  const m = MODULE_MAP[id as ModuleId]
  const ms = useSettings((s) => s.settings.modules[id as ModuleId])
  if (!m) return <Glass><EmptyState icon={SearchX} title="Module not found" hint="That address does not match any Chimper module." action={<Link to="/modules"><Button variant="primary">Browse modules</Button></Link>} /></Glass>
  const Screen = ms.enabled && m.ready ? SCREENS[m.id] : undefined
  if (Screen) return <Screen />
  return (
    <>
      <PageHeader title={m.name} subtitle={m.tagline} />
      {m.ready && !ms.enabled ? (
        <Glass><EmptyState icon={PowerOff} title="This module is turned off" hint="Your data is kept and comes back as soon as you turn it on again."
          action={<Link to="/settings"><Button variant="primary">Open settings</Button></Link>} /></Glass>
      ) : (
        <Glass className="p-2">
          <EmptyState icon={Hourglass} title="Coming after v1.0"
            hint={`${m.name} is planned for a future release and has no screens yet. Nothing is lost: any settings you save for it will be waiting.`}
            action={<div className="flex flex-wrap justify-center gap-2">{m.features.map((f) => <span key={f.id} className="rounded-full border border-white/10 bg-white/8 px-3 py-1 text-xs text-ink-dim">{f.label}</span>)}</div>} />
        </Glass>
      )}
    </>
  )
}
