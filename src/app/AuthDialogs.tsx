import { useState } from 'react'
import { Download } from 'lucide-react'
import { downloadJson } from '../lib/download'
import { useAuth } from '../stores/auth'
import { confirmAccountSwitch, declineAccountSwitch, useSync } from '../stores/sync'
import { Button, Glass } from '../design/ui'
import { useScrollLock } from '../lib/overlay'

/** Scrolls when its content is taller than the screen (short phones, landscape) and keeps clear of the notch and home indicator. */
function Overlay({ children, label }: { children: React.ReactNode; label: string }) {
  useScrollLock()
  return (
    <div role="dialog" aria-modal="true" aria-label={label}
      className="fixed inset-0 z-50 flex overflow-y-auto overscroll-contain bg-black/60 p-4 pt-[max(1rem,env(safe-area-inset-top))] pr-[max(1rem,env(safe-area-inset-right))] pb-[max(1rem,env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))] backdrop-blur-sm">
      <Glass className="m-auto w-full max-w-md p-5">{children}</Glass>
    </div>
  )
}
const input = 'min-h-11 w-full rounded-xl bg-white/10 px-3 text-base outline-none focus:ring-2 focus:ring-accent md:text-sm'

/** Shown when the signed-in account differs from the one this device's data belongs to. Nothing is cleared until confirmed. */
function SwitchDialog() {
  const foreign = useSync((s) => s.foreign)
  const [busy, setBusy] = useState(false), [failed, setFailed] = useState<string | null>(null)
  if (!foreign) return null
  const prev = foreign.prevEmail ?? 'another account'
  return (
    <Overlay label="Different account">
      <h2 className="mb-2 text-lg font-semibold">This device has data from {prev}</h2>
      <p className="mb-2 text-sm text-ink-dim">
        You’re signing in as {foreign.newEmail ?? 'a different account'}. Sync is paused and nothing has been changed or uploaded.
        {foreign.unsynced > 0 && <> <strong>{foreign.unsynced} item(s) from {prev} haven’t synced yet</strong> and exist only on this device.</>}
      </p>
      <p className="mb-4 text-sm text-ink-dim">Switching saves a backup of the current local data first (kept on this device and downloaded as a file), then loads {foreign.newEmail ?? 'the new account'}’s data.</p>
      {failed && <p role="alert" className="mb-3 text-sm text-accent">Couldn’t switch: {failed}</p>}
      <div className="flex flex-col gap-2">
        <Button variant="primary" disabled={busy} onClick={async () => {
          setBusy(true); setFailed(null)
          try { const exp = await confirmAccountSwitch(); if (exp) downloadJson(exp) } catch (e) { setFailed((e as Error).message) } finally { setBusy(false) }
        }}>
          <Download size={16} /> Back up and switch account
        </Button>
        <Button disabled={busy} onClick={() => void declineAccountSwitch()}>Cancel and sign out (keep local data)</Button>
      </div>
    </Overlay>
  )
}

/** Shown after the user opens a password-reset email link. */
function RecoveryDialog() {
  const { recovery, setNewPassword, signOut } = useAuth()
  const [pw, setPw] = useState(''), [msg, setMsg] = useState<string | null>(null), [busy, setBusy] = useState(false)
  if (!recovery) return null
  return (
    <Overlay label="Set a new password">
      <form onSubmit={async (e) => { e.preventDefault(); setBusy(true); setMsg(await setNewPassword(pw)); setBusy(false) }} className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Set a new password</h2>
        <input className={input} type="password" required minLength={8} autoComplete="new-password" placeholder="New password (8+ characters)" value={pw} onChange={(e) => setPw(e.target.value)} />
        {msg && <p role="alert" className="text-xs text-ink-dim">{msg}</p>}
        <Button variant="primary" type="submit" disabled={busy}>Update password</Button>
        <Button type="button" onClick={() => void signOut()}>Cancel</Button>
      </form>
    </Overlay>
  )
}

export const AuthDialogs = () => <><RecoveryDialog /><SwitchDialog /></>
