import type { ErrorKind } from '../sync/errors'
import type { UiSyncState } from './sync'

export type SyncTone = 'ok' | 'busy' | 'offline' | 'problem'
export interface SyncStatus { label: string; detail: string; tone: SyncTone }

/** One wording for every place that shows sync state. `held` = records set aside because they cannot be uploaded as they are. */
export function syncStatus(s: { state: UiSyncState; errorKind?: ErrorKind; error?: string; pending: number; held: number }): SyncStatus {
  const out = (label: string, detail: string, tone: SyncTone): SyncStatus => ({ label, detail, tone })
  if (s.state === 'blocked') return out('Paused · choose account', 'Sync is paused until you choose an account.', 'problem')
  if (s.state === 'syncing') return out('Syncing…', 'Syncing…', 'busy')
  if (s.state === 'offline') return out(s.pending ? `Offline · ${s.pending} pending` : 'Offline', 'Offline. Changes are saved on this device and sync when you reconnect.', 'offline')
  if (s.state === 'auth') return out('Sign in again', 'Your session has expired. Sign out and sign in again. Changes stay on this device.', 'problem')
  if (s.state === 'error' && s.errorKind === 'permission') return out('Permission denied', `The server refused access to your data. Signing in again won’t help. ${s.error ?? ''}`.trim(), 'problem')
  if (s.state === 'error' && s.errorKind === 'server') return out('Server problem', 'The sync server is having trouble. Chimper will keep retrying; changes stay on this device.', 'problem')
  if (s.held) return out(`${s.held} need${s.held === 1 ? 's' : ''} attention`, `${s.held} change(s) couldn’t be uploaded. They are safe on this device; see below.`, 'problem')
  if (s.state === 'error') return out('Sync problem', `Sync problem: ${s.error ?? 'unknown error'}`, 'problem')
  if (s.pending) return out(`${s.pending} pending`, `${s.pending} change(s) waiting to sync.`, 'ok')
  return s.state === 'synced' ? out('Synced', 'Up to date', 'ok') : out('Not synced yet', 'Waiting for the first sync.', 'ok')
}
