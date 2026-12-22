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

const BACKOFF = [5_000, 15_000, 60_000, 300_000]

/** Starts automatic sync for a signed-in user: on change, on reconnect/focus, on interval, and on Realtime events. */
export function startSync(userId: string, email: string | undefined, hooks: ControllerHooks): () => void {
  const sb = supabase
  if (!sb) return () => {}
  const remote = supabaseRemote(sb)
  let stopped = false, blocked = false, fails = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let retry: ReturnType<typeof setTimeout> | undefined
  let channel: RealtimeChannel | undefined

  const run = async () => {
    if (stopped || blocked) return
    hooks.onStatus('syncing')
    const r = await syncNow(remote)
    if (stopped) return
    hooks.onResult(r)
    clearTimeout(retry)
    if (r.phase === 'offline' || r.phase === 'error') retry = setTimeout(() => void run(), BACKOFF[Math.min(fails++, BACKOFF.length - 1)])
    else fails = 0
  }
  const schedule = (ms = 800) => { clearTimeout(timer); timer = setTimeout(() => void run(), ms) }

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
  const online = () => schedule(0)
  const visible = () => { if (document.visibilityState === 'visible') schedule(0) }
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
