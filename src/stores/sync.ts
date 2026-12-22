import { create } from 'zustand'
import { startSync } from '../sync/controller'
import { readLastSynced } from '../sync/controller'
import { useAuth } from './auth'
import { useSettings } from './settings'

export type UiSyncState = 'local' | 'syncing' | 'synced' | 'offline' | 'error' | 'auth'
interface State { state: UiSyncState; error?: string; lastSyncedAt?: number }
export const useSync = create<State>(() => ({ state: 'local' }))

let stop: (() => void) | null = null
let currentUser: string | null = null

/** Wires auth session -> sync lifecycle. Call once at app start. */
export function initSync() {
  const apply = (userId: string | null) => {
    if (userId === currentUser) return
    stop?.(); stop = null; currentUser = userId
    if (!userId) { useSync.setState({ state: 'local', error: undefined }); return }
    stop = startSync(userId, {
      onStatus: (s) => useSync.setState((p) => ({ ...p, state: s === 'idle' ? 'synced' : s })),
      onResult: (r) => {
        void readLastSynced().then((t) => useSync.setState({ lastSyncedAt: t }))
        useSync.setState({ state: r.phase === 'idle' ? 'synced' : r.phase, error: r.error })
        if (r.changedTables.includes('settings')) void useSettings.getState().hydrate()
      },
    })
  }
  apply(useAuth.getState().session?.user.id ?? null)
  useAuth.subscribe((s) => apply(s.session?.user.id ?? null))
}
