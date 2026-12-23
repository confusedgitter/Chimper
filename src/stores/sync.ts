import { create } from 'zustand'
import { startSync, readLastSynced } from '../sync/controller'
import { switchAccount, type ForeignAccount } from '../sync/engine'
import type { LocalExport } from '../db/backup'
import { useAuth } from './auth'
import { useSettings } from './settings'
import { useStorage } from './storage'

export type UiSyncState = 'local' | 'syncing' | 'synced' | 'offline' | 'error' | 'auth' | 'blocked'
interface State {
  state: UiSyncState; error?: string; lastSyncedAt?: number
  /** Set while sync is paused because this device holds another account's data. */
  foreign?: ForeignAccount & { newEmail?: string }
}
export const useSync = create<State>(() => ({ state: 'local' }))

let stop: (() => void) | null = null
let currentUser: string | null = null

function begin(userId: string, email?: string) {
  stop = startSync(userId, email, {
    onStatus: (s) => useSync.setState((p) => ({ ...p, state: s === 'idle' ? 'synced' : s })),
    onResult: (r) => {
      void readLastSynced().then((t) => useSync.setState({ lastSyncedAt: t }))
      useSync.setState({ state: r.phase === 'idle' ? 'synced' : r.phase, error: r.error })
      if (r.pulled > 0) useStorage.getState().dismissWiped() // data came back from the server: the "possibly wiped" hint no longer applies
      if (r.changedTables.includes('settings')) void useSettings.getState().hydrate()
    },
    onForeign: (f) => useSync.setState({ state: 'blocked', foreign: { ...f, newEmail: email } }),
  })
}

/** Wires auth session -> sync lifecycle. Call once at app start. */
export function initSync() {
  const apply = (userId: string | null, email?: string) => {
    if (userId === currentUser) return
    stop?.(); stop = null; currentUser = userId
    useSync.setState({ foreign: undefined })
    if (!userId) { useSync.setState({ state: 'local', error: undefined }); return }
    begin(userId, email)
  }
  const cur = () => useAuth.getState().session?.user
  apply(cur()?.id ?? null, cur()?.email)
  useAuth.subscribe((s) => apply(s.session?.user.id ?? null, s.session?.user.email))
}

/**
 * User chose "back up and switch". The previous account's data is snapshotted into the backup DB first
 * (inside switchAccount); the export is returned so the UI can also offer it as a file download.
 */
export async function confirmAccountSwitch(): Promise<LocalExport | null> {
  const user = useAuth.getState().session?.user
  if (!user || !useSync.getState().foreign) return null
  stop?.(); stop = null
  const exp = await switchAccount(user.id, user.email)
  await useSettings.getState().hydrate()
  useSync.setState({ foreign: undefined, state: 'local' })
  begin(user.id, user.email)
  return exp
}

/** User declined: sign out so nothing is uploaded or overwritten. Local data is untouched. */
export async function declineAccountSwitch() { await useAuth.getState().signOut() }
