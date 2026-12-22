import { beforeEach, describe, expect, it, vi } from 'vitest'

// Fake supabase module: lets us fire PASSWORD_RECOVERY before/after the store initialises.
const state = vi.hoisted(() => ({ recovery: false, listeners: new Set<() => void>(), calls: [] as unknown[] }))
vi.mock('../db/supabase', () => ({
  isSupabaseConfigured: true,
  authRedirectUrl: () => 'https://app.example/',
  isRecoveryPending: () => state.recovery,
  onRecovery: (f: () => void) => { state.listeners.add(f); return () => state.listeners.delete(f) },
  clearRecovery: () => { state.recovery = false },
  supabase: { auth: {
    getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => ({}),
    resetPasswordForEmail: async (...a: unknown[]) => { state.calls.push(['reset', ...a]); return { error: null } },
    updateUser: async (a: { password: string }) => ({ error: a.password.length < 8 ? { message: 'weak' } : null }),
  } },
}))

beforeEach(() => { vi.resetModules(); state.recovery = false; state.calls = [] })

describe('password recovery', () => {
  it('uses the allow-listed redirect URL', async () => {
    const { useAuth } = await import('./auth'); await useAuth.getState().resetPassword('a@b.c')
    expect(state.calls[0]).toEqual(['reset', 'a@b.c', { redirectTo: 'https://app.example/' }])
  })
  it('detects a recovery event that fired before init', async () => {
    state.recovery = true
    const { useAuth } = await import('./auth'); await useAuth.getState().init()
    expect(useAuth.getState().recovery).toBe(true)
  })
  it('detects a recovery event that fires after init, and clears it once the password is set', async () => {
    const { useAuth } = await import('./auth'); await useAuth.getState().init()
    state.recovery = true; state.listeners.forEach((f) => f())
    expect(useAuth.getState().recovery).toBe(true)
    expect(await useAuth.getState().setNewPassword('short')).toBe('weak'); expect(useAuth.getState().recovery).toBe(true)
    expect(await useAuth.getState().setNewPassword('longenough1')).toBeNull(); expect(useAuth.getState().recovery).toBe(false)
  })
})
