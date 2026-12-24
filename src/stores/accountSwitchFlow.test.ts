import 'fake-indexeddb/auto'
import type { Session } from '@supabase/supabase-js'
import { expect, it, vi } from 'vitest'
import type { Snapshot } from '../db/backup'

// Real stores and engine. Only the network-facing controller is replaced (by its binding step), and the backup is delayed.
const gate = vi.hoisted(() => ({ hold: null as null | (() => Promise<void>) }))
/** The session supabase has in shared storage; another tab can change it before this page's store hears of it. */
const stored = vi.hoisted(() => ({ user: null as string | null }))
vi.mock('../db/supabase', async (orig) => ({
  ...(await orig<object>()),
  supabase: { auth: { getSession: async () => ({ data: { session: stored.user ? { user: { id: stored.user } } : null } }) } },
}))
vi.mock('../db/backup', async (orig) => {
  const m = await orig<typeof import('../db/backup')>()
  return { ...m, saveSnapshot: async (s: Omit<Snapshot, 'id'>) => { const h = gate.hold; gate.hold = null; await h?.(); return m.saveSnapshot(s) } }
})
vi.mock('../sync/controller', async () => {
  const { bindUser } = await import('../sync/engine')
  return {
    readLastSynced: async () => undefined,
    startSync: (userId: string, email: string | undefined, hooks: { onForeign: (f: unknown) => void }) => {
      let stopped = false
      void bindUser(userId, email).then((r) => { if (!stopped && r !== 'ok') hooks.onForeign(r) })
      return () => { stopped = true }
    },
  }
})
const { useAuth } = await import('./auth'), { confirmAccountSwitch, initSync, useSync } = await import('./sync')
const { db } = await import('../db/schema'), { backups } = await import('../db/backup'), { bindUser } = await import('../sync/engine')
const { adoptOwner } = await import('../db/owner'), { createRecord } = await import('../db/records')
const signIn = (id: string | null) => { stored.user = id; page(id) }
/** Only this page's auth state, leaving shared storage as it was. */
const page = (id: string | null) => useAuth.setState({ session: id ? { user: { id, email: id } } as Session : null })
const add = (id: string) => createRecord('tasks', { title: id } as never, id)

it('the signed-in account changes while the backup is being written: nothing is cleared, and retrying works', async () => {
  await bindUser('A'); await adoptOwner(); await add('a-task'); initSync()
  signIn('B'); await vi.waitFor(() => expect(useSync.getState().foreign).toBeDefined())
  const changes = [
    () => signIn('C'), // this page hears of another account
    () => signIn(null), // ...or of a sign-out
    () => page('C'), // the page changed although storage still says B: only the check inside the clearing transaction sees it
    () => { stored.user = 'C' }, // storage changed although the page has not heard yet: only the stored-session check sees it
  ]
  for (const change of changes) {
    let release!: () => void, reached!: () => void
    const atBackup = new Promise<void>((r) => { reached = r }), held = new Promise<void>((r) => { release = r })
    gate.hold = () => { reached(); return held }
    const attempt = confirmAccountSwitch(); await atBackup
    change(); release()
    await expect(attempt).rejects.toThrow('changed during the switch')
    expect((await db.meta.get('syncUserId'))!.value).toBe('A'); expect(await db.tasks.count()).toBe(1); expect(await db.syncQueue.count()).toBe(1)
    expect(await db.meta.get('switching')).toBeUndefined()
    signIn('B'); await vi.waitFor(() => expect(useSync.getState().foreign).toBeDefined())
  }
  expect(await backups.snapshots.count()).toBe(4)
  await confirmAccountSwitch()
  expect((await db.meta.get('syncUserId'))!.value).toBe('B'); expect(await db.tasks.count()).toBe(0)
  await add('b-task'); expect(await db.tasks.count()).toBe(1)
})
