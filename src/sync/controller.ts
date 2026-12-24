import type { RealtimeChannel } from '@supabase/supabase-js'
import { onLocalChange } from '../db/events'
import { supabase } from '../db/supabase'
import { bindUser, getMeta, syncNow, type ForeignAccount, type SyncPhase, type SyncResult } from './engine'
import { supabaseRemote } from './remote'

export interface ControllerHooks {
  onStatus: (phase: SyncPhase | 'syncing', error?: string) => void
  onResult: (r: SyncResult) => void
  /** Local data belongs to another account: sync stays paused until the user decides. */
  onForeign: (f: ForeignAccount) => void
}

const RETRY_BASE_MS = 5_000, RETRY_MAX_MS = 300_000
export const retryDelay = (failures: number) => Math.min(RETRY_BASE_MS * 2 ** failures, RETRY_MAX_MS)

/** Starts automatic sync for a signed-in user: on change, on reconnect/focus, on interval, and on Realtime events. */
export function startSync(userId: string, email: string | undefined, hooks: ControllerHooks): () => void {
  const sb = supabase
  if (!sb) return () => {}
  const remote = supabaseRemote(sb, userId)
  let stopped = false, blocked = false, fails = 0, notBefore = 0, wasOffline = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let retry: ReturnType<typeof setTimeout> | undefined
  let channel: RealtimeChannel | undefined

  const run = async () => {
    if (stopped || blocked) return
    hooks.onStatus('syncing')
    const r = await syncNow(remote, userId)
    if (stopped) return
    hooks.onResult(r)
    clearTimeout(retry)
    wasOffline = r.phase === 'offline'
    if (r.phase === 'offline' || r.phase === 'error') {
      const delay = retryDelay(fails++)
      notBefore = Date.now() + delay
      retry = setTimeout(() => void run(), delay)
    } else resetBackoff()
  }
  const resetBackoff = () => { fails = 0; notBefore = 0; clearTimeout(retry) }
  // While backing off, the interval, local edits, focus and Realtime wait for the retry timer instead of adding requests.
  const schedule = (ms = 800) => { if (Date.now() < notBefore) return; clearTimeout(timer); timer = setTimeout(() => void run(), ms) }

  void (async () => {
    const bound = await bindUser(userId, email)
    if (stopped) return
    if (bound !== 'ok') { blocked = true; hooks.onForeign(bound); return }
    void run()
    channel = sb.channel(`records:${userId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'records', filter: `user_id=eq.${userId}` }, () => schedule(300))
      .subscribe()
  })()

  const unsubLocal = onLocalChange(() => schedule())
  const online = () => { resetBackoff(); schedule(0) } // reconnect, or the user pressing "Sync now" / "Retry"
  // A phone resuming may never fire `online`, so returning to the app retries straight away if the last failure was connectivity.
  const visible = () => { if (document.visibilityState !== 'visible') return; if (wasOffline) resetBackoff(); schedule(0) }
  window.addEventListener('online', online)
  const offline = () => hooks.onStatus('offline')
  window.addEventListener('offline', offline)
  document.addEventListener('visibilitychange', visible)
  const interval = setInterval(() => schedule(0), 60_000)

  return () => {
    stopped = true
    clearTimeout(timer); clearTimeout(retry); clearInterval(interval)
    unsubLocal(); window.removeEventListener('online', online); window.removeEventListener('offline', offline); document.removeEventListener('visibilitychange', visible)
    if (channel) void sb.removeChannel(channel)
  }
}

export const readLastSynced = () => getMeta<number>('lastSyncedAt')
