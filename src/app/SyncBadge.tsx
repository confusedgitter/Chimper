import { Link } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { AlertTriangle, Cloud, CloudOff, Loader2, LogIn, WifiOff } from 'lucide-react'
import { db } from '../db/schema'
import { useAuth } from '../stores/auth'
import { useSync } from '../stores/sync'

export function SyncBadge() {
  const configured = useAuth((s) => s.configured)
  const signedIn = useAuth((s) => !!s.session)
  const { state, error } = useSync()
  const pending = useLiveQuery(() => db.syncQueue.count(), [], 0)
  const conflicts = useLiveQuery(() => db.conflicts.count(), [], 0)

  let icon = <CloudOff size={14} />, text = 'Local only'
  if (!configured) text = 'Local only · sync not configured'
  else if (!signedIn) { icon = <LogIn size={14} />; text = 'Sign in to sync' }
  else if (state === 'blocked') { icon = <AlertTriangle size={14} className="text-accent" />; text = 'Paused · choose account' }
  else if (state === 'syncing') { icon = <Loader2 size={14} className="animate-spin" />; text = 'Syncing…' }
  else if (state === 'offline') { icon = <WifiOff size={14} />; text = `Offline${pending ? ` · ${pending} pending` : ''}` }
  else if (state === 'error' || state === 'auth') { icon = <AlertTriangle size={14} className="text-accent" />; text = state === 'auth' ? 'Sign in again' : 'Sync problem' }
  else { icon = <Cloud size={14} />; text = pending ? `${pending} pending` : 'Synced' }

  return (
    <Link to="/settings#account" title={error} className="mb-1 flex items-center gap-2 rounded-xl px-3 py-2 text-xs text-ink-faint hover:text-ink">
      {icon} <span className="truncate">{text}</span>{conflicts > 0 && <span className="ml-auto rounded-full bg-accent/30 px-1.5">{conflicts}</span>}
    </Link>
  )
}
