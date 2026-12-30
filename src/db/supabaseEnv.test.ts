import { describe, expect, it } from 'vitest'
import { looksLikeSecretKey, readSupabaseEnv } from './supabaseEnv'

const jwt = (role: string) => `h.${btoa(JSON.stringify({ role })).replace(/=+$/, '')}.s`

describe('readSupabaseEnv', () => {
  it('treats missing, empty and whitespace values as not configured', () => {
    expect(readSupabaseEnv(undefined, undefined)).toEqual({ ok: false, reason: 'missing' })
    expect(readSupabaseEnv('', 'k')).toEqual({ ok: false, reason: 'missing' })
    expect(readSupabaseEnv('   ', '   ')).toEqual({ ok: false, reason: 'missing' })
  })
  it('trims whitespace and trailing slashes', () => {
    expect(readSupabaseEnv(' https://abc.supabase.co/ ', ` ${jwt('anon')} `)).toEqual({ ok: true, url: 'https://abc.supabase.co', anonKey: jwt('anon') })
  })
  it('accepts a publishable key', () => {
    expect(readSupabaseEnv('https://abc.supabase.co', 'sb_publishable_abc').ok).toBe(true)
  })
  it('rejects malformed and insecure URLs but allows local http', () => {
    expect(readSupabaseEnv('abc.supabase.co', 'k')).toEqual({ ok: false, reason: 'invalid-url' })
    expect(readSupabaseEnv('http://abc.supabase.co', 'k')).toEqual({ ok: false, reason: 'invalid-url' })
    expect(readSupabaseEnv('http://localhost:54321', 'k').ok).toBe(true)
  })
  it('refuses service-role and secret keys', () => {
    expect(readSupabaseEnv('https://abc.supabase.co', jwt('service_role'))).toEqual({ ok: false, reason: 'secret-key' })
    expect(readSupabaseEnv('https://abc.supabase.co', 'sb_secret_abc')).toEqual({ ok: false, reason: 'secret-key' })
    expect(looksLikeSecretKey(jwt('anon'))).toBe(false)
  })
})
