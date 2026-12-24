import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { LogOut, RefreshCw } from 'lucide-react'
import { deleteSnapshot, listSnapshots } from '../db/backup'
import { db } from '../db/schema'
import { downloadJson } from '../lib/download'
import { dismissConflict, heldOps, restoreConflict, retryHeld } from '../sync/engine'
import { useAuth } from '../stores/auth'
import { useSync } from '../stores/sync'
import { syncStatus } from '../stores/syncStatus'
import { Button, Glass } from '../design/ui'

const input = 'min-h-11 w-full rounded-xl bg-white/10 px-3 text-base outline-none focus:ring-2 focus:ring-accent md:text-sm'

export function AccountPanel() {
  const { configured, session, signIn, signUp, signOut, resetPassword } = useAuth()
  const { state, error, errorKind, lastSyncedAt } = useSync()
  const conflicts = useLiveQuery(() => db.conflicts.orderBy('at').reverse().toArray(), [], [])
  const snaps = useLiveQuery(() => listSnapshots(), [], [])
  const pending = useLiveQuery(() => db.syncQueue.count(), [], 0)
  const held = useLiveQuery(heldOps, [], [])
  const [email, setEmail] = useState(''), [password, setPassword] = useState('')
  const [mode, setMode] = useState<'in' | 'up'>('in')
  const [msg, setMsg] = useState<string | null>(null), [busy, setBusy] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setMsg(null)
    setMsg(await (mode === 'in' ? signIn(email, password) : signUp(email, password))); setBusy(false)
  }

  return (
    <div id="account" className="mb-6">
      <h2 className="mb-2 text-sm text-ink-dim">Account &amp; sync</h2>
      <Glass className="p-4">
        {!configured ? (
          <p className="text-sm text-ink-dim">Cloud sync isn’t configured. Add <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code> to <code>.env.local</code> and restart. The app works fully offline meanwhile.</p>
        ) : session ? (
          <div className="flex flex-col gap-3">
            <div className="text-sm"><div className="font-medium">{session.user.email}</div>
              <div className="text-xs text-ink-dim">
                {syncStatus({ state, errorKind, error, pending, held: held.length }).detail}
                {' · '}{pending} pending{lastSyncedAt ? ` · last sync ${new Date(lastSyncedAt).toLocaleTimeString()}` : ''}
              </div></div>
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => window.dispatchEvent(new Event('online'))}><RefreshCw size={16} /> Sync now</Button>
              <Button onClick={() => void signOut()}><LogOut size={16} /> Sign out</Button>
            </div>
            <p className="text-xs text-ink-faint">Signing out keeps your data on this device. Signing in as a different account asks first and saves a backup of this device’s data.</p>
          </div>
        ) : (
          <form onSubmit={submit} className="flex flex-col gap-3">
            <input className={input} type="email" required autoComplete="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} />
            <input className={input} type="password" required minLength={8} autoComplete={mode === 'in' ? 'current-password' : 'new-password'} placeholder="Password (8+ characters)" value={password} onChange={(e) => setPassword(e.target.value)} />
            {msg && <p role="status" className="text-xs text-ink-dim">{msg}</p>}
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" type="submit" disabled={busy}>{mode === 'in' ? 'Sign in' : 'Create account'}</Button>
              <Button type="button" onClick={() => setMode(mode === 'in' ? 'up' : 'in')}>{mode === 'in' ? 'Need an account?' : 'Have an account?'}</Button>
              {mode === 'in' && <Button type="button" disabled={!email} onClick={async () => setMsg(await resetPassword(email))}>Forgot password</Button>}
            </div>
          </form>
        )}
        {held.length > 0 && (
          <div className="mt-4 border-t border-white/10 pt-3" role="status">
            <h3 className="mb-1 text-xs tracking-wider text-ink-faint uppercase">Couldn’t upload ({held.length})</h3>
            <p className="mb-2 text-xs text-ink-dim">These changes are kept on this device and in your backups. Editing the item tries again, or retry now.</p>
            {held.map((o) => <div key={o.seq} className="py-1 text-sm break-words">{o.table}/{o.recordId} <span className="text-xs text-ink-faint">· {o.error}</span></div>)}
            {session && <Button className="mt-1" onClick={() => void retryHeld().then(() => window.dispatchEvent(new Event('online')))}><RefreshCw size={16} /> Retry</Button>}
          </div>
        )}
        {snaps.length > 0 && (
          <div className="mt-4 border-t border-white/10 pt-3">
            <h3 className="mb-1 text-xs tracking-wider text-ink-faint uppercase">Local backups ({snaps.length})</h3>
            <p className="mb-2 text-xs text-ink-dim">Saved automatically when you switched accounts or restored a backup. Kept until you delete them.</p>
            {snaps.map((b) => (
              <div key={b.id} className="flex items-center justify-between gap-2 py-1 text-sm">
                <span className="min-w-0 truncate">{b.email ?? 'Unknown account'} · {new Date(b.createdAt).toLocaleString()}{b.unsynced ? ` · ${b.unsynced} unsynced` : ''}</span>
                <span className="flex shrink-0 gap-1"><Button onClick={() => downloadJson(b.payload)}>Download</Button><Button onClick={() => void deleteSnapshot(b.id!)}>Delete</Button></span>
              </div>
            ))}
          </div>
        )}
        {conflicts.length > 0 && (
          <div className="mt-4 border-t border-white/10 pt-3">
            <h3 className="mb-1 text-xs tracking-wider text-ink-faint uppercase">Sync conflicts ({conflicts.length})</h3>
            <p className="mb-2 text-xs text-ink-dim">Edits on two devices collided. The newest was kept; the other is saved here.</p>
            {conflicts.map((c) => (
              <div key={c.id} className="flex items-center justify-between gap-2 py-1 text-sm">
                <span className="min-w-0 truncate">{c.table}/{c.recordId} · {new Date(c.updatedAt).toLocaleString()}</span>
                <span className="flex shrink-0 gap-1"><Button onClick={() => void restoreConflict(c.id!)}>Restore</Button><Button onClick={() => void dismissConflict(c.id!)}>Dismiss</Button></span>
              </div>
            ))}
          </div>
        )}
      </Glass>
    </div>
  )
}
