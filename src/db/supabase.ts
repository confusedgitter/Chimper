import { createClient, type SupabaseClient } from '@supabase/supabase-js'

import { readSupabaseEnv } from './supabaseEnv'

const env = readSupabaseEnv(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_ANON_KEY)
// A bad value (typo, service-role key) must not crash startup or reach the browser: the app stays local-only.
if (!env.ok && env.reason !== 'missing') console.error(`Chimper: Supabase settings ignored (${env.reason}). Running local-only.`)

/** Only the public anon key is ever used in the browser. Null when not configured (app stays local-only). */
export const supabase: SupabaseClient | null =
  env.ok ? createClient(env.url, env.anonKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } }) : null
export const isSupabaseConfigured = supabase !== null

/** Where auth emails (confirm / reset) send the user back to. Must be in Supabase's redirect allow-list. */
export const authRedirectUrl = () => window.location.origin + import.meta.env.BASE_URL

// The client processes the recovery link during its own async init, which can emit PASSWORD_RECOVERY before any
// React code subscribes. Subscribing here, synchronously at module load, guarantees the event is never missed.
let recovery = false
const recoveryListeners = new Set<() => void>()
supabase?.auth.onAuthStateChange((event) => {
  if (event === 'PASSWORD_RECOVERY') { recovery = true; recoveryListeners.forEach((f) => f()) }
})
export const isRecoveryPending = () => recovery
export const onRecovery = (fn: () => void) => { recoveryListeners.add(fn); return () => { recoveryListeners.delete(fn) } }
export const clearRecovery = () => { recovery = false }
