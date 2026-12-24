/**
 * Sync error taxonomy. Pure (no db / network imports) so the engine, transport and tests share one classifier.
 * The kind drives the phase: network -> 'offline', auth -> 'auth', everything else -> 'error'. Queued data is
 * never touched by classification.
 */
export type ErrorKind = 'network' | 'auth' | 'permission' | 'server' | 'validation' | 'unknown'

/** Session missing/expired/rejected: the user must sign in again. */
export class AuthError extends Error {}

/** Transport-level failure: no complete HTTP response was received (offline, DNS, dropped connection, timeout). */
export class NetworkError extends Error {}

/** The account this work started for is no longer the active one. Its result must be dropped, never applied. */
export class AccountChangedError extends Error { constructor(message = 'The account changed while syncing') { super(message) } }

/** The server answered with an error. `status` is the HTTP status (0 if unknown), `code` the Postgres/PostgREST code. */
export class RemoteError extends Error {
  code: string
  status: number
  constructor(message: string, code = '', status = 0) { super(message); this.code = code; this.status = status }
}

/**
 * Messages browsers/runtimes use when fetch() itself fails. Deliberately specific: a generic `TypeError`
 * (e.g. "Cannot read properties of undefined") is a programming error and must never look like being offline.
 * "network error" is Chrome's message when the connection drops while the response body is being read.
 * AbortError/TimeoutError are included because the request got no response (treated as connectivity trouble).
 */
const FETCH_FAILURE = /(^|:\s)(failed to fetch|load failed|networkerror when attempting to fetch|network request failed|network error$|the internet connection appears to be offline|the network connection was lost|aborterror|timeouterror)/i
export const looksLikeFetchFailure = (message: string) => FETCH_FAILURE.test(message)

/**
 * Classifies the failure itself. It deliberately ignores `navigator.onLine`: a connection that drops mid-sync must
 * not relabel an unrelated validation, server or programming error as offline.
 */
export function classifyError(e: unknown): ErrorKind {
  if (e instanceof AuthError) return 'auth'
  if (e instanceof NetworkError) return 'network'
  if (e instanceof RemoteError) {
    if (e.status === 0 && !e.code && looksLikeFetchFailure(e.message)) return 'network'
    if (e.status >= 500 || e.status === 408 || e.status === 429 || /^(08|53|57|XX)/.test(e.code)) return 'server'
    if (e.status === 403 || e.code === '42501') return 'permission'
    if ((e.status >= 400 && e.status < 500) || /^(22|23|42|PGRST)/.test(e.code)) return 'validation'
    return 'unknown'
  }
  if (e instanceof Error && looksLikeFetchFailure(e.message)) return 'network'
  return 'unknown'
}

/**
 * Failures caused by this record's own content (bad value, broken constraint, too large): retrying it unchanged cannot work.
 * Deliberately narrow: anything that could hit every record (missing function, permissions, outage) must not match.
 */
export const isRecordError = (e: unknown) => e instanceof RemoteError && (/^(22|23)|^5400[01]$/.test(e.code) || e.status === 413)

export const phaseFor = (kind: ErrorKind): 'offline' | 'auth' | 'error' => (kind === 'network' ? 'offline' : kind === 'auth' ? 'auth' : 'error')
