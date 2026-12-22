import { useEffect } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AuthDialogs } from './app/AuthDialogs'
import { Shell } from './app/Shell'
import { Dashboard } from './dashboard/Dashboard'
import { ModulePage } from './pages/ModulePage'
import { ModulesPage } from './pages/ModulesPage'
import { SettingsPage } from './pages/SettingsPage'
import { useSettings } from './stores/settings'
import { useAuth } from './stores/auth'
import { initSync } from './stores/sync'

export default function App() {
  const ready = useSettings((s) => s.ready)
  const accent = useSettings((s) => s.settings.accent)
  const hydrate = useSettings((s) => s.hydrate)
  useEffect(() => { void hydrate().then(() => useAuth.getState().init()).then(initSync) }, [hydrate])
  useEffect(() => { document.documentElement.dataset.accent = accent }, [accent])

  if (!ready) return <div className="bg-aurora h-full" />
  return (
    <BrowserRouter>
      <AuthDialogs />
      <Routes>
        <Route element={<Shell />}>
          <Route index element={<Dashboard />} />
          <Route path="m/:id" element={<ModulePage />} />
          <Route path="modules" element={<ModulesPage />} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </BrowserRouter>
  )
}
