import type { Table } from 'dexie'
import { AccountChangedError } from '../sync/errors'
import { db } from './schema'

/**
 * Who owns the local data, and the guard every account-sensitive write goes through. `epoch` goes up each time the data is
 * replaced by another account's, so work started before A -> B -> A stays invalid although the account id matches again.
 * Both values live in `meta`, so a guard inside a transaction that includes `meta` is ordered against a switch in any tab.
 */
export interface Owner { userId?: string; epoch: number }
export async function readOwner(): Promise<Owner> {
  const [user, epoch] = await db.meta.bulkGet(['syncUserId', 'ownerEpoch'])
  return { userId: user?.value as string | undefined, epoch: (epoch?.value as number | undefined) ?? 0 }
}

/** Set while a switch backs up and clears. It expires so a tab killed mid-switch cannot block writes for good. */
export const SWITCH_LOCK = 'switching'
export const SWITCH_LOCK_MS = 120_000
export interface SwitchLock { token: string; at: number }
export async function activeSwitch(): Promise<SwitchLock | undefined> {
  const lock = (await db.meta.get(SWITCH_LOCK))?.value as SwitchLock | undefined
  return lock && Date.now() - lock.at < SWITCH_LOCK_MS ? lock : undefined
}

/**
 * What this page stands for. `loaded` is the owner its in-memory state was read under (unset until the app adopts it at
 * start). `session` is who is signed in on this page: null = signed out, undefined = not known yet.
 */
let loaded: Owner | undefined
let session: string | null | undefined
export const setPageSession = (userId: string | null) => { session = userId }
export const pageSession = () => session

const changed = new Set<() => void>()
/** The page's identity is not stored data, so anything showing `isPageStale` has to be told when it changes. */
export const onPageOwnerChange = (fn: () => void) => { changed.add(fn); return () => { changed.delete(fn) } }
const setLoaded = (o: Owner | undefined) => { loaded = o; changed.forEach((f) => f()) }

/** Take on the current owner: only at start, or right after this page itself replaced the data. */
export const adoptOwner = async () => setLoaded(await readOwner())
/** After this page linked unowned data to `userId`. Never moves to another data generation or away from another account. */
export async function claimPage(userId: string) {
  const now = await readOwner()
  if (loaded && now.epoch === loaded.epoch && now.userId === userId && (loaded.userId ?? userId) === userId) setLoaded(now)
}
export const forgetPageOwner = () => { loaded = undefined; session = undefined }

/** True once the data was replaced or changed hands since this page loaded it. */
function isStale(now: Owner) {
  if (!loaded) return false
  if (now.epoch !== loaded.epoch) return true
  // Unowned data linked to the account signed in here is still this page's data.
  return now.userId !== loaded.userId && !(loaded.userId === undefined && now.userId === session)
}
export const isPageStale = async () => isStale(await readOwner())

/** Call inside a transaction that includes `meta`, before writing anything a user did on this page. */
export async function assertWritable() {
  if (await activeSwitch()) throw new AccountChangedError('Accounts are being switched. Try again in a moment.')
  const now = await readOwner()
  if (isStale(now)) throw new AccountChangedError('This device switched accounts in another tab or window. Reload to continue.')
  if (session && now.userId && now.userId !== session) throw new AccountChangedError('This device holds another account’s data. Choose “Back up and switch” or sign out first.')
}

/** A guarded local write: the check and the changes commit together or not at all. */
export const userWrite = <T>(tables: Table[], fn: () => Promise<T>) =>
  db.transaction('rw', [...tables, db.meta], async () => { await assertWritable(); return fn() })
