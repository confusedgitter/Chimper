/** Reads and validates the browser-safe Supabase settings. Pure: no client is created here. */
export type SupabaseEnv =
  | { ok: true; url: string; anonKey: string }
  | { ok: false; reason: 'missing' | 'invalid-url' | 'secret-key' }

/** True for a service-role/secret key, which must never run in a browser. */
export function looksLikeSecretKey(key: string): boolean {
  if (key.startsWith('sb_secret_')) return true
  const part = key.split('.')[1]
  if (!part) return false
  try {
    const json = atob(part.replace(/-/g, '+').replace(/_/g, '/'))
    return (JSON.parse(json) as { role?: unknown }).role === 'service_role'
  } catch { return false }
}

export function readSupabaseEnv(rawUrl: unknown, rawKey: unknown): SupabaseEnv {
  const url = typeof rawUrl === 'string' ? rawUrl.trim().replace(/\/+$/, '') : ''
  const anonKey = typeof rawKey === 'string' ? rawKey.trim() : ''
  if (!url || !anonKey) return { ok: false, reason: 'missing' }
  try {
    const u = new URL(url)
    const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1'
    if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) return { ok: false, reason: 'invalid-url' }
  } catch { return { ok: false, reason: 'invalid-url' } }
  if (looksLikeSecretKey(anonKey)) return { ok: false, reason: 'secret-key' }
  return { ok: true, url, anonKey }
}
