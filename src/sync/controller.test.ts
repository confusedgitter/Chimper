import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const sync = vi.hoisted(() => ({ syncNow: vi.fn(), bindUser: vi.fn(), getMeta: vi.fn() }))
const sb = vi.hoisted(() => {
  const channel = { on: vi.fn(), subscribe: vi.fn() }
  channel.on.mockReturnValue(channel); channel.subscribe.mockReturnValue(channel)
  return { channel, client: { channel: vi.fn(() => channel), removeChannel: vi.fn() } }
})
vi.mock('./engine', () => sync)
vi.mock('./remote', () => ({ supabaseRemote: () => ({}) }))
vi.mock('../db/supabase', () => ({ supabase: sb.client }))

import { emitLocalChange } from '../db/events'
import { startSync, type ControllerHooks } from './controller'
import type { SyncResult } from './engine'

const result = (phase: SyncResult['phase']): SyncResult => ({ phase, pushed: 0, pulled: 0, conflicts: 0, changedTables: [] })
const win = new EventTarget(), doc = Object.assign(new EventTarget(), { visibilityState: 'visible' })
let hooks: ControllerHooks, stop: () => void

const start = async () => { stop = startSync('u1', 'a@x.com', hooks); await vi.advanceTimersByTimeAsync(0) }

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('window', win); vi.stubGlobal('document', doc)
  doc.visibilityState = 'visible'
  sync.syncNow.mockReset().mockResolvedValue(result('idle'))
  sync.bindUser.mockReset().mockResolvedValue('ok')
  sb.client.channel.mockClear(); sb.client.removeChannel.mockClear(); sb.channel.on.mockClear()
  hooks = { onStatus: vi.fn(), onResult: vi.fn(), onForeign: vi.fn() }
})
afterEach(() => { stop?.(); vi.useRealTimers(); vi.unstubAllGlobals() })

describe('sync controller', () => {
  it('runs an initial sync and subscribes to Realtime after binding the user', async () => {
    await start()
    expect(sync.bindUser).toHaveBeenCalledWith('u1', 'a@x.com')
    expect(sync.syncNow).toHaveBeenCalledTimes(1)
    expect(sb.client.channel).toHaveBeenCalledWith('records:u1')
    expect(hooks.onResult).toHaveBeenCalledWith(result('idle'))
  })

  it('debounces bursts of local changes into one sync', async () => {
    await start(); sync.syncNow.mockClear()
    emitLocalChange(); emitLocalChange(); emitLocalChange()
    await vi.advanceTimersByTimeAsync(799); expect(sync.syncNow).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(2); expect(sync.syncNow).toHaveBeenCalledTimes(1)
  })

  it('syncs on reconnect, on becoming visible, and on the 60s interval, but not when hidden', async () => {
    await start(); sync.syncNow.mockClear()
    win.dispatchEvent(new Event('online')); await vi.advanceTimersByTimeAsync(0); expect(sync.syncNow).toHaveBeenCalledTimes(1)
    doc.visibilityState = 'hidden'; doc.dispatchEvent(new Event('visibilitychange')); await vi.advanceTimersByTimeAsync(0)
    expect(sync.syncNow).toHaveBeenCalledTimes(1)
    doc.visibilityState = 'visible'; doc.dispatchEvent(new Event('visibilitychange')); await vi.advanceTimersByTimeAsync(0)
    expect(sync.syncNow).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(60_000); await vi.advanceTimersByTimeAsync(1); expect(sync.syncNow.mock.calls.length).toBeGreaterThanOrEqual(3)
  })

  it('retries with growing backoff after offline/error results and resets after success', async () => {
    sync.syncNow.mockResolvedValue(result('offline'))
    await start(); expect(sync.syncNow).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(4_999); expect(sync.syncNow).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(2); expect(sync.syncNow).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(15_000); expect(sync.syncNow).toHaveBeenCalledTimes(3)
    sync.syncNow.mockResolvedValue(result('idle'))
    await vi.advanceTimersByTimeAsync(60_000); expect(sync.syncNow.mock.calls.length).toBeGreaterThanOrEqual(4)
  })

  it('hands the failure reason and kind to onResult unchanged', async () => {
    const failed: SyncResult = { ...result('offline'), error: 'TypeError: Failed to fetch', errorKind: 'network' }
    sync.syncNow.mockResolvedValue(failed)
    await start()
    expect(hooks.onResult).toHaveBeenCalledWith(failed)
  })

  it('does not auto-retry on an auth result', async () => {
    sync.syncNow.mockResolvedValue(result('auth'))
    await start(); const n = sync.syncNow.mock.calls.length
    await vi.advanceTimersByTimeAsync(59_000); expect(sync.syncNow.mock.calls.length).toBe(n)
  })

  it('stays paused and never syncs when the device holds another account', async () => {
    const foreign = { prevUserId: 'u0', prevEmail: 'old@x.com', unsynced: 2 }
    sync.bindUser.mockResolvedValue(foreign)
    await start()
    expect(hooks.onForeign).toHaveBeenCalledWith(foreign)
    emitLocalChange(); win.dispatchEvent(new Event('online')); await vi.advanceTimersByTimeAsync(120_000)
    expect(sync.syncNow).not.toHaveBeenCalled(); expect(sb.client.channel).not.toHaveBeenCalled()
  })

  it('stop() cancels timers, listeners and the Realtime channel', async () => {
    await start(); sync.syncNow.mockClear()
    stop()
    emitLocalChange(); win.dispatchEvent(new Event('online')); await vi.advanceTimersByTimeAsync(120_000)
    expect(sync.syncNow).not.toHaveBeenCalled(); expect(sb.client.removeChannel).toHaveBeenCalledTimes(1)
  })
})
