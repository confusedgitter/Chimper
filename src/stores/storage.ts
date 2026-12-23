import { create } from 'zustand'
import { checkPossibleWipe, onStorageBlocked, onStorageVersionChange, onStorageWriteFailure, type StorageFailure } from '../db/health'
import { getMeta, SYNCED_TABLES } from '../sync/engine'

interface State {
  /** Database could not be opened at startup: the app shows the error screen instead of a blank page. */
  openFailure?: StorageFailure
  /** Our own open/upgrade is waiting on another tab/window. */
  blocked: boolean
  /** Another tab/window upgraded the database; this page's connection is closed until reload. */
  staleConnection: boolean
  writeFailure?: StorageFailure
  possiblyWiped: boolean
  persisted?: boolean; usage?: number; quota?: number; lastExportedAt?: number
  setOpenFailure: (f?: StorageFailure) => void
  dismissWriteFailure: () => void
  dismissWiped: () => void
  refresh: () => Promise<void>
  requestPersist: () => Promise<void>
  runWipeCheck: () => Promise<void>
}

export const useStorage = create<State>((set, get) => ({
  blocked: false, staleConnection: false, possiblyWiped: false,
  setOpenFailure: (openFailure) => set({ openFailure }),
  dismissWriteFailure: () => set({ writeFailure: undefined }),
  dismissWiped: () => set({ possiblyWiped: false }),
  runWipeCheck: async () => { try { set({ possiblyWiped: await checkPossibleWipe(SYNCED_TABLES) }) } catch { /* hint only */ } },
  refresh: async () => {
    const s = typeof navigator !== 'undefined' ? navigator.storage : undefined
    const [persisted, est, lastExportedAt] = await Promise.all([
      s?.persisted?.().catch(() => undefined), s?.estimate?.().catch(() => undefined), getMeta<number>('lastExportedAt').catch(() => undefined),
    ])
    set({ persisted, usage: est?.usage, quota: est?.quota, lastExportedAt })
  },
  requestPersist: async () => { try { await navigator.storage?.persist?.() } catch { /* best effort */ } await get().refresh() },
}))

onStorageBlocked((blocked) => useStorage.setState({ blocked }))
onStorageVersionChange(() => useStorage.setState({ staleConnection: true }))
onStorageWriteFailure((writeFailure) => useStorage.setState({ writeFailure }))
