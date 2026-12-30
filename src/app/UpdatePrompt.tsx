import { useEffect } from 'react'
import { RefreshCw } from 'lucide-react'
import { useRegisterSW } from 'virtual:pwa-register/react'
import { Button } from '../design/ui'
import { notify } from '../stores/feedback'
import { UPDATE_CHECK_MS, useAppUpdate } from '../stores/appUpdate'

/**
 * Registers the service worker and lets the user decide when a new version is applied.
 * A waiting worker is only activated (and the page reloaded) by the "Reload" button, never automatically.
 */
export function UpdatePrompt() {
  const { needRefresh, offlineReady, deferred, setNeedRefresh, setOfflineReady, defer } = useAppUpdate()
  const { updateServiceWorker } = useRegisterSW({
    onRegisteredSW(_url, reg) {
      if (!reg) return
      const check = () => { if (navigator.onLine) void reg.update().catch(() => { /* offline or server unreachable: try again later */ }) }
      setInterval(check, UPDATE_CHECK_MS)
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'visible') return
        useAppUpdate.setState({ deferred: false }) // "Later" only lasts until the app is next opened
        check()
      })
    },
    onNeedRefresh() { setNeedRefresh(true) },
    onOfflineReady() { setOfflineReady(true) },
  })

  useEffect(() => {
    if (!offlineReady) return
    notify('Chimper is ready to work offline.')
    setOfflineReady(false)
  }, [offlineReady, setOfflineReady])

  if (!needRefresh || deferred) return null
  return (
    <div role="alert" className="pointer-events-none fixed inset-x-0 bottom-24 z-[65] flex justify-center px-4 md:bottom-6 md:justify-end md:px-6">
      <div className="glass anim-pop pointer-events-auto flex w-full max-w-md items-center gap-3 rounded-2xl bg-[#2a1230]/95 p-3 text-sm shadow-xl">
        <RefreshCw size={18} className="shrink-0 text-accent" aria-hidden />
        <span className="min-w-0 flex-1">A new version of Chimper is ready. Your data stays as it is.</span>
        <Button onClick={defer}>Later</Button>
        <Button variant="primary" onClick={() => void updateServiceWorker(true)}>Reload</Button>
      </div>
    </div>
  )
}
