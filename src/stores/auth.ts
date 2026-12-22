import { create } from 'zustand'
import type { Session } from '@supabase/supabase-js'
import { authRedirectUrl, clearRecovery, isRecoveryPending, isSupabaseConfigured, onRecovery, supabase } from '../db/supabase'

interface State {
  configured: boolean
  loading: boolean
  session: Session | null
  /** True after the user opened a password-reset link: they must set a new password. */
  recovery: boolean
  init: () => Promise<void>
  signIn: (email: string, password: string) => Promise<string | null>
  signUp: (email: string, password: string) => Promise<string | null>
  resetPassword: (email: string) => Promise<string | null>
  setNewPassword: (password: string) => Promise<string | null>
  signOut: () => Promise<void>
}

let started = false
export const useAuth = create<State>((set) => ({
  configured: isSupabaseConfigured,
  loading: isSupabaseConfigured,
  session: null,
  recovery: false,
  init: async () => {
    if (!supabase || started) { set({ loading: false }); return }
    started = true
    const { data } = await supabase.auth.getSession()
    set({ session: data.session, loading: false, recovery: isRecoveryPending() })
    onRecovery(() => set({ recovery: true }))
    supabase.auth.onAuthStateChange((_e, session) => set({ session }))
  },
  signIn: async (email, password) => {
    const { error } = await supabase!.auth.signInWithPassword({ email, password })
    return error?.message ?? null
  },
  signUp: async (email, password) => {
    const { data, error } = await supabase!.auth.signUp({ email, password, options: { emailRedirectTo: authRedirectUrl() } })
    if (error) return error.message
    return data.session ? null : 'Check your email to confirm your account, then sign in.'
  },
  resetPassword: async (email) => {
    const { error } = await supabase!.auth.resetPasswordForEmail(email, { redirectTo: authRedirectUrl() })
    return error?.message ?? 'Password reset email sent.'
  },
  setNewPassword: async (password) => {
    const { error } = await supabase!.auth.updateUser({ password })
    if (error) return error.message
    clearRecovery(); set({ recovery: false }); return null
  },
  // Local data stays on the device after sign-out.
  signOut: async () => { await supabase?.auth.signOut() },
}))
