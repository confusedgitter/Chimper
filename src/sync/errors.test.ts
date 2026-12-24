import { afterEach, describe, expect, it, vi } from 'vitest'
import { AuthError, NetworkError, RemoteError, classifyError, phaseFor } from './errors'

afterEach(() => vi.unstubAllGlobals())

describe('classifyError', () => {
  it.each([
    [new AuthError('x'), 'auth'],
    [new NetworkError('x'), 'network'],
    [new Error('TypeError: Failed to fetch'), 'network'],
    [new TypeError('Failed to fetch'), 'network'],
    [new Error('Load failed'), 'network'],
    [new RemoteError('Failed to fetch', '', 0), 'network'],
    [new TypeError('network error'), 'network'],
    [new Error('unexpected network error in reducer'), 'unknown'],
    [new RemoteError('boom', 'XX000', 500), 'server'],
    [new RemoteError('slow down', '', 429), 'server'],
    [new RemoteError('bad', '22023', 400), 'validation'],
    [new RemoteError('denied', '42501', 403), 'permission'],
    [new RemoteError('weird', '', 0), 'unknown'],
    [new TypeError("Cannot read properties of undefined (reading 'x')"), 'unknown'],
    [new Error('something else'), 'unknown'],
    ['a string', 'unknown'],
  ])('%s', (e, kind) => expect(classifyError(e)).toBe(kind))

  it.each([
    [new AuthError('x'), 'auth'],
    [new RemoteError('bad', '22023', 400), 'validation'],
    [new RemoteError('denied', '42501', 403), 'permission'],
    [new RemoteError('boom', 'XX000', 500), 'server'],
    [new TypeError('x is not a function'), 'unknown'],
    [new NetworkError('x'), 'network'],
  ])('navigator.onLine === false does not relabel %s', (e, kind) => {
    vi.stubGlobal('navigator', { onLine: false })
    expect(classifyError(e)).toBe(kind)
  })
  it('maps kinds to phases', () => {
    expect(phaseFor('network')).toBe('offline'); expect(phaseFor('auth')).toBe('auth')
    for (const k of ['permission', 'server', 'validation', 'unknown'] as const) expect(phaseFor(k)).toBe('error')
  })
})
