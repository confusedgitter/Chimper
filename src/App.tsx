import { useCallback, useEffect } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AuthDialogs } from './app/AuthDialogs'
import { UpdatePrompt } from './app/UpdatePrompt'
import { StorageErrorScreen } from './app/StorageErrorScreen'
import { classifyStorageError, installDbGuards, openDatabase } from './db/health'
import { adoptOwner } from './db/owner'
import { useStorage } from './stores/storage'
import { Shell } from './app/Shell'
import { Dashboard } from './dashboard/Dashboard'
import { ModulePage } from './pages/ModulePage'
import { ModulesPage } from './pages/ModulesPage'
import { SettingsPage } from './pages/SettingsPage'
import { useSettings } from './stores/settings'
import { useAuth } from './stores/auth'
import { initSync } from './stores/sync'

export default function App() {
  // The update prompt lives outside the ready/failure branches so a broken start can still be fixed by an update.
  return <><UpdatePrompt /><AppContent /></>
}

function AppContent() {
  const ready = useSettings((s) => s.ready)
  const accent = useSettings((s) => s.settings.accent)
  const hydrate = useSettings((s) => s.hydrate)
  const failure = useStorage((s) => s.openFailure)
  // Opens IndexedDB first so a failure shows a message (and a retry) instead of a permanently blank screen.
  const boot = useCallback(async () => {
    const st = useStorage.getState()
    st.setOpenFailure(undefined); installDbGuards()
    try {
      const r = await openDatabase()
      if (!r.ok) { st.setOpenFailure({ kind: r.kind, message: r.message }); return }
      await adoptOwner() // before hydrating: anything this page shows or saves belongs to this data generation
      await hydrate()
      await st.runWipeCheck() // hint only; runs before sync can repopulate anything
      await useAuth.getState().init(); initSync()
      void st.refresh()
    } catch (e) { st.setOpenFailure(classifyStorageError(e)) }
  }, [hydrate])
  useEffect(() => { void boot() }, [boot])
  useEffect(() => { document.documentElement.dataset.accent = accent }, [accent])

  if (failure) return <StorageErrorScreen onRetry={() => void boot()} />
  if (!ready) return (
    <div className="bg-aurora grid h-full place-items-center" role="status" aria-label="Loading Chimper">
      <div className="flex flex-col items-center gap-3"><img src="/favicon.svg" alt="" className="anim-breathe size-16 rounded-2xl shadow-lg" /><div className="font-display text-2xl">Chimper</div></div>
    </div>
  )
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
