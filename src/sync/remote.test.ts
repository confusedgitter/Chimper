import { createClient } from '@supabase/supabase-js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { classifyError, phaseFor } from './errors'
import { AuthError, NetworkError, RemoteError, supabaseRemote } from './remote'

// Uses the real supabase-js client with only fetch() replaced, so the error shapes are the library's own.
const remoteWith = (fetch: typeof globalThis.fetch, auth: unknown = { data: { session: { access_token: 'token-u1', user: { id: 'u1' } } }, error: null }) => {
  const sb = createClient('http://supabase.test', 'anon-key', { global: { fetch }, auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } })
  vi.spyOn(sb.auth, 'getSession').mockResolvedValue(auth as Awaited<ReturnType<typeof sb.auth.getSession>>)
  return supabaseRemote(sb, 'u1')
}
const responds = (status: number, body: unknown) => remoteWith(async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }))
const rejects = (e: Error) => remoteWith(async () => { throw e })
const pg = (code: string, message: string) => ({ code, message, details: null, hint: null })
const input = { table: 'tasks', id: 't1', data: { title: 'x' }, updatedAt: 1 }
const failure = (p: Promise<unknown>): Promise<Error> => p.then(() => { throw new Error('expected a rejection') }, (e: Error) => e)
const pushError = (r: ReturnType<typeof remoteWith>) => failure(r.push(input, 'dev'))
const verdict = (e: Error) => { const kind = classifyError(e); return [kind, phaseFor(kind)] }

afterEach(() => vi.useRealTimers())

describe('supabaseRemote error mapping', () => {
  it.each([
    ['Chrome', new TypeError('Failed to fetch')],
    ['Safari', new TypeError('Load failed')],
    ['Firefox', new TypeError('NetworkError when attempting to fetch resource.')],
    ['timeout', new DOMException('signal timed out', 'TimeoutError')],
    ['abort', new DOMException('The user aborted a request.', 'AbortError')],
  ])('network: %s fetch failure', async (_n, cause) => {
    const e = await pushError(rejects(cause))
    expect(e).toBeInstanceOf(NetworkError); expect(e.message).toContain(cause.message); expect(verdict(e)).toEqual(['network', 'offline'])
  })
  it('network: connection dropped while the response body is being read', async () => {
    const e = await pushError(remoteWith(async () => new Response(new ReadableStream({ start: (c) => c.error(new TypeError('network error')) }))))
    expect(e).toBeInstanceOf(NetworkError); expect(verdict(e)).toEqual(['network', 'offline'])
  })
  it('network: pull maps the same way once the library gives up its own retries', async () => {
    vi.useFakeTimers()
    const p = failure(rejects(new TypeError('Failed to fetch')).pull(0, 10))
    await vi.runAllTimersAsync()
    expect(await p).toBeInstanceOf(NetworkError)
  })

  it.each([
    ['401 expired JWT', 401, pg('PGRST303', 'JWT expired')],
    ['401 invalid JWT', 401, pg('PGRST301', 'No suitable key or wrong key type')],
    ['401 without a code', 401, { message: 'Invalid API key' }],
    ['push_record() with no signed-in user (28000)', 403, pg('28000', 'not authenticated')],
  ])('auth: %s', async (_n, status, body) => {
    const e = await pushError(responds(status, body))
    expect(e).toBeInstanceOf(AuthError); expect(e.message).toBe(body.message); expect(verdict(e)).toEqual(['auth', 'auth'])
  })

  it.each([
    ['permission denied', pg('42501', 'permission denied for table records')],
    ['no code', { message: 'Forbidden' }],
    ['non-JSON body', '<html>Forbidden</html>'],
  ])('403 is an access problem, never a sign-in prompt: %s', async (_n, body) => {
    const e = await pushError(responds(403, body))
    expect(e).not.toBeInstanceOf(AuthError); expect(e).toMatchObject({ status: 403 }); expect(verdict(e)).toEqual(['permission', 'error'])
  })
  it('403 maps the same way on pull', async () => {
    expect(verdict(await failure(responds(403, pg('42501', 'permission denied')).pull(0, 10)))).toEqual(['permission', 'error'])
  })

  it.each([
    [500, pg('XX000', 'internal error')], [503, pg('53300', 'too many connections')], [502, '<html>Bad gateway</html>'], [429, { message: 'Too many requests' }],
  ])('server: HTTP %i', async (status, body) => {
    const e = await pushError(responds(status, body))
    expect(e).toBeInstanceOf(RemoteError); expect(e).toMatchObject({ status }); expect(verdict(e)).toEqual(['server', 'error'])
  })
  it('a server error that merely mentions a fetch failure is still a server error', async () => {
    expect(verdict(await pushError(responds(500, { message: 'Failed to fetch' })))).toEqual(['server', 'error'])
  })

  it.each([
    [400, pg('22023', 'invalid data')], [409, pg('23505', 'duplicate key value')],
  ])('validation: HTTP %i', async (status, body) => {
    const e = await pushError(responds(status, body))
    expect(e).toMatchObject({ status, code: body.code, message: body.message }); expect(verdict(e)).toEqual(['validation', 'error'])
  })

  it('unknown: an unexpected exception inside the request is not offline', async () => {
    const e = await pushError(rejects(new TypeError("Cannot read properties of undefined (reading 'x')")))
    expect(e).toBeInstanceOf(RemoteError); expect(verdict(e)).toEqual(['unknown', 'error'])
  })
  it('unknown: a 200 response that is not JSON (e.g. a Wi-Fi login page)', async () => {
    expect(verdict(await pushError(responds(200, '<html>Log in to Wi-Fi</html>')))).toEqual(['unknown', 'error'])
  })
  it('returns data untouched on success', async () => {
    expect(await responds(200, [{ id: 't1' }]).pull(0, 10)).toEqual([{ id: 't1' }])
  })

  it('pins the token of its own account to every request', async () => {
    const seen: (string | null)[] = []
    const r = remoteWith(async (_u, init) => { seen.push(new Headers(init?.headers).get('authorization')); return new Response('[]') })
    await r.push(input, 'dev'); await r.pull(0, 10); expect(seen).toEqual(['Bearer token-u1', 'Bearer token-u1'])
  })
  it.each([
    ['another account is signed in', { data: { session: { access_token: 'token-u2', user: { id: 'u2' } } }, error: null }, 'unknown'],
    ['nobody is signed in', { data: { session: null }, error: null }, 'auth'],
    ['the refresh token was rejected', { data: { session: null }, error: { message: 'Invalid Refresh Token', status: 400, code: 'refresh_token_not_found' } }, 'auth'],
    ['the token refresh failed offline', { data: { session: null }, error: { message: 'Failed to fetch', status: 0 } }, 'network'],
    ['the auth server is down', { data: { session: null }, error: { message: 'Bad gateway', status: 502 } }, 'server'],
  ])('sends nothing when %s', async (_n, auth, kind) => {
    const fetch = vi.fn(async () => new Response('[]')), r = remoteWith(fetch, auth)
    for (const p of [r.push(input, 'dev'), r.pull(0, 10)]) expect(classifyError(await failure(p))).toBe(kind)
    expect(fetch).not.toHaveBeenCalled()
  })
  it('uses the refreshed token of the same account on the next request', async () => {
    const seen: (string | null)[] = []
    const sb = createClient('http://supabase.test', 'anon-key', { global: { fetch: async (_u, init) => { seen.push(new Headers(init?.headers).get('authorization')); return new Response('[]') } }, auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } })
    let token = 'old'
    vi.spyOn(sb.auth, 'getSession').mockImplementation(async () => ({ data: { session: { access_token: token, user: { id: 'u1' } } }, error: null }) as never)
    const r = supabaseRemote(sb, 'u1'); await r.pull(0, 10); token = 'new'; await r.pull(0, 10)
    expect(seen).toEqual(['Bearer old', 'Bearer new'])
  })
})
