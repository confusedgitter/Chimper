import { Link } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { AlertTriangle, Cloud, CloudOff, Loader2, LogIn, WifiOff } from 'lucide-react'
import { db } from '../db/schema'
import { useAuth } from '../stores/auth'
import { useSync } from '../stores/sync'
import { syncStatus } from '../stores/syncStatus'
import { heldOps } from '../sync/engine'

export function SyncBadge() {
  const configured = useAuth((s) => s.configured)
  const signedIn = useAuth((s) => !!s.session)
  const { state, error, errorKind } = useSync()
  const pending = useLiveQuery(() => db.syncQueue.count(), [], 0)
  const conflicts = useLiveQuery(() => db.conflicts.count(), [], 0)

  const held = useLiveQuery(async () => (await heldOps()).length, [], 0)

  let icon = <CloudOff size={14} />, text = 'Local only'
  if (!configured) text = 'Local only · sync not configured'
  else if (!signedIn) { icon = <LogIn size={14} />; text = 'Sign in to sync' }
  else {
    const status = syncStatus({ state, errorKind, error, pending, held })
    text = status.label
    icon = status.tone === 'busy' ? <Loader2 size={14} className="animate-spin" /> : status.tone === 'offline' ? <WifiOff size={14} />
      : status.tone === 'problem' ? <AlertTriangle size={14} className="text-accent" /> : <Cloud size={14} />
  }

  return (
    <Link to="/settings#account" title={error} className="mb-1 flex items-center gap-2 rounded-xl px-3 py-2 text-xs text-ink-faint hover:text-ink">
      {icon} <span className="truncate">{text}</span>{conflicts > 0 && <span className="ml-auto rounded-full bg-accent/30 px-1.5">{conflicts}</span>}
    </Link>
  )
}
