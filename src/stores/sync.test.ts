import 'fake-indexeddb/auto'
import type { Session } from '@supabase/supabase-js'
import { expect, it, vi } from 'vitest'
const { started, gate } = vi.hoisted(() => ({ started: [] as string[], gate: { run: null as null | (() => void), result: {} as object | null } }))
vi.mock('../sync/controller', () => ({ startSync: (u: string) => { started.push(`start ${u}`); return () => started.push(`stop ${u}`) }, readLastSynced: async () => undefined }))
vi.mock('../sync/engine', async (o) => ({ ...(await o<object>()), switchAccount: async () => { gate.run?.(); return gate.result } }))
const { useAuth } = await import('./auth'), { confirmAccountSwitch, initSync, useSync } = await import('./sync')
const { adoptOwner, forgetPageOwner, isPageStale } = await import('../db/owner'), { db } = await import('../db/schema')
const as = (id: string | null) => useAuth.setState({ session: id ? { user: { id, email: id } } as Session : null })
it('session changes while a confirmed switch is running', async () => {
  as('B'); initSync(); useSync.setState({ state: 'blocked', foreign: { prevUserId: 'A', unsynced: 0 } })
  gate.run = () => { as('C'); useSync.setState({ state: 'blocked', foreign: { prevUserId: 'B', unsynced: 0 } }) }
  await confirmAccountSwitch()
  expect(started).toEqual(['start B', 'stop B', 'start C']); expect(useSync.getState()).toMatchObject({ state: 'blocked', foreign: { prevUserId: 'B' } })
})
it('only the page that performed the switch adopts the new data', async () => {
  for (const [result, stale] of [[{}, false], [null, true]] as const) {
    forgetPageOwner(); await db.delete(); await db.open(); await adoptOwner(); gate.result = result
    gate.run = () => { void db.meta.put({ key: 'ownerEpoch', value: 1 }) }
    as(`D${stale}`); useSync.setState({ foreign: { prevUserId: 'A', unsynced: 0 } })
    await confirmAccountSwitch(); expect(await isPageStale()).toBe(stale)
  }
})
