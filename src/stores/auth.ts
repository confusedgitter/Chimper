import { create } from 'zustand'
import type { Session } from '@supabase/supabase-js'
import { isSupabaseConfigured, supabase } from '../db/supabase'

interface State {
  configured: boolean
  loading: boolean
  session: Session | null
  init: () => Promise<void>
  signIn: (email: string, password: string) => Promise<string | null>
  signUp: (email: string, password: string) => Promise<string | null>
  resetPassword: (email: string) => Promise<string | null>
  signOut: () => Promise<void>
}

let started = false
export const useAuth = create<State>((set) => ({
  configured: isSupabaseConfigured,
  loading: isSupabaseConfigured,
  session: null,
  init: async () => {
    if (!supabase || started) { set({ loading: false }); return }
    started = true
    const { data } = await supabase.auth.getSession()
    set({ session: data.session, loading: false })
    supabase.auth.onAuthStateChange((_e, session) => set({ session }))
  },
  signIn: async (email, password) => {
    const { error } = await supabase!.auth.signInWithPassword({ email, password })
    return error?.message ?? null
  },
  signUp: async (email, password) => {
    const { data, error } = await supabase!.auth.signUp({ email, password, options: { emailRedirectTo: window.location.origin } })
    if (error) return error.message
    return data.session ? null : 'Check your email to confirm your account, then sign in.'
  },
  resetPassword: async (email) => {
    const { error } = await supabase!.auth.resetPasswordForEmail(email, { redirectTo: window.location.origin })
    return error?.message ?? 'Password reset email sent.'
  },
  // Local data stays on the device after sign-out.
  signOut: async () => { await supabase?.auth.signOut() },
}))
