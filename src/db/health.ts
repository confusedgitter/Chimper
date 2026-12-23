import { db } from './schema'

/** IndexedDB health: classifies open/write failures and surfaces blocked/stale-connection events. No UI imports. */
export type StorageFailureKind = 'unavailable' | 'blocked' | 'version' | 'quota' | 'closed' | 'unknown'
export interface StorageFailure { kind: StorageFailureKind; message: string }

const name = (e: unknown): string => (e as { name?: string } | null)?.name ?? ''
const inner = (e: unknown): unknown => (e as { inner?: unknown } | null)?.inner

export function classifyStorageError(e: unknown): StorageFailure {
  const names = [name(e), name(inner(e))]
  const msg = (e as { message?: string } | null)?.message ?? String(e)
  const has = (...n: string[]) => names.some((x) => n.includes(x))
  if (has('QuotaExceededError')) return { kind: 'quota', message: 'This device is out of storage space for Chimper. Free up space, then try again.' }
  if (has('VersionError')) return { kind: 'version', message: 'The stored data is from a newer version of Chimper than this page. Reload to get the latest version.' }
  if (has('DatabaseClosedError')) return { kind: 'closed', message: 'The database was closed, usually because Chimper updated in another tab or window. Reload to continue.' }
  if (has('MissingAPIError', 'SecurityError', 'InvalidStateError', 'OpenFailedError') || typeof indexedDB === 'undefined')
    return { kind: 'unavailable', message: 'Browser storage is unavailable. This happens in some private-browsing modes, or when storage is restricted or full.' }
  return { kind: 'unknown', message: msg }
}

type Listener = () => void
const listeners = { blocked: new Set<(on: boolean) => void>(), versionchange: new Set<Listener>(), writeFailure: new Set<(f: StorageFailure) => void>() }
export const onStorageBlocked = (fn: (on: boolean) => void) => { listeners.blocked.add(fn); return () => { listeners.blocked.delete(fn) } }
export const onStorageVersionChange = (fn: Listener) => { listeners.versionchange.add(fn); return () => { listeners.versionchange.delete(fn) } }
export const onStorageWriteFailure = (fn: (f: StorageFailure) => void) => { listeners.writeFailure.add(fn); return () => { listeners.writeFailure.delete(fn) } }

/** Called by the write paths when a local write fails; the error is still rethrown by the caller. */
export const reportWriteFailure = (e: unknown) => { const f = classifyStorageError(e); listeners.writeFailure.forEach((fn) => fn(f)) }

let installed = false
/** Idempotent. Never forces a reload: it only reports. Dexie closes this connection on versionchange so the other tab can upgrade. */
export function installDbGuards() {
  if (installed) return
  installed = true
  db.on('blocked', () => listeners.blocked.forEach((fn) => fn(true)))
  db.on('versionchange', () => { listeners.versionchange.forEach((fn) => fn()) })
}

export async function openDatabase(): Promise<{ ok: true } | ({ ok: false } & StorageFailure)> {
  try { await db.open(); listeners.blocked.forEach((fn) => fn(false)); return { ok: true } } catch (e) { return { ok: false, ...classifyStorageError(e) } }
}

// Best-effort "was Chimper used here before?" marker. localStorage can be cleared together with IndexedDB and can be unavailable,
// so this is only ever a hint for a notice: it never triggers any automatic action, and absence of the marker proves nothing.
const MARKER = 'chimper:seen'
const marker = {
  get: () => { try { return localStorage.getItem(MARKER) !== null } catch { return false } },
  set: () => { try { localStorage.setItem(MARKER, String(Date.now())) } catch { /* unavailable */ } },
}
export async function hasAnyLocalData(tables: readonly string[]): Promise<boolean> {
  for (const t of tables) if ((await db.table(t).count()) > 0) return true
  return false
}
/** Returns true when the database is empty although this browser remembers Chimper data existing. Read-only apart from refreshing the marker when data exists. */
export async function checkPossibleWipe(tables: readonly string[]): Promise<boolean> {
  const had = marker.get(), has = await hasAnyLocalData(tables)
  if (has) { marker.set(); return false }
  return had
}
export const refreshSeenMarker = () => marker.set()
