import { create } from 'zustand'

/** State of the service-worker update flow. The UI (UpdatePrompt) owns the registration; this only holds what to show. */
interface State {
  /** A new version is installed and waiting. Nothing changes until the user reloads. */
  needRefresh: boolean
  /** The first install finished: the app can now start without a network. */
  offlineReady: boolean
  /** User chose "Later" for this waiting version. */
  deferred: boolean
  setNeedRefresh: (v: boolean) => void
  setOfflineReady: (v: boolean) => void
  defer: () => void
}

export const useAppUpdate = create<State>((set) => ({
  needRefresh: false, offlineReady: false, deferred: false,
  setNeedRefresh: (needRefresh) => set({ needRefresh, deferred: false }),
  setOfflineReady: (offlineReady) => set({ offlineReady }),
  defer: () => set({ deferred: true }),
}))

/** How often an open app asks the server whether a new version exists. */
export const UPDATE_CHECK_MS = 60 * 60 * 1000
