import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { AlertTriangle, X } from 'lucide-react'
import { isPageStale, onPageOwnerChange } from '../db/owner'
import { useStorage } from '../stores/storage'
import { Button } from '../design/ui'

/** Non-blocking notices. Nothing here reloads the page by itself: the user chooses when. */
export function StorageBanner() {
  const { blocked, staleConnection, writeFailure, possiblyWiped, dismissWriteFailure, dismissWiped } = useStorage()
  const [adoption, setAdoption] = useState(0)
  useEffect(() => onPageOwnerChange(() => setAdoption((n) => n + 1)), [])
  const oldAccount = useLiveQuery(isPageStale, [adoption], false)
  const notes: { key: string; text: string; action?: React.ReactNode; dismiss?: () => void }[] = []
  if (oldAccount) notes.push({ key: 'account', text: 'This device switched accounts, so this page has paused saving. Reload to continue.', action: <Button onClick={() => window.location.reload()}>Reload</Button> })
  if (staleConnection) notes.push({ key: 'stale', text: 'Chimper was updated in another tab or window, so this one has paused saving. Reload to continue.', action: <Button onClick={() => window.location.reload()}>Reload</Button> })
  if (blocked) notes.push({ key: 'blocked', text: 'A Chimper update is waiting. Close other Chimper tabs or windows to finish it.' })
  if (writeFailure) notes.push({ key: 'write', text: `Couldn’t save your last change. ${writeFailure.message}`, dismiss: dismissWriteFailure })
  if (possiblyWiped) notes.push({ key: 'wiped', text: 'Chimper was used on this device before, but no data was found. The browser may have cleared its storage (this notice is only a hint). Nothing has been changed. Sign in to sync it back, or import a backup in Settings.', dismiss: dismissWiped })
  if (!notes.length) return null
  return (
    <div className="mb-4 flex flex-col gap-2">
      {notes.map((n) => (
        <div key={n.key} role="alert" className="glass flex items-start gap-3 rounded-2xl p-3 text-sm">
          <AlertTriangle size={18} className="mt-0.5 shrink-0 text-accent" />
          <span className="min-w-0 flex-1">{n.text}</span>
          {n.action}
          {n.dismiss && <button aria-label="Dismiss" onClick={n.dismiss} className="grid size-11 shrink-0 place-items-center rounded-full bg-white/10 md:size-8"><X size={16} /></button>}
        </div>
      ))}
    </div>
  )
}
