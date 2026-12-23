import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { checkPossibleWipe, classifyStorageError, installDbGuards, onStorageBlocked, onStorageVersionChange, openDatabase, reportWriteFailure, onStorageWriteFailure, refreshSeenMarker } from './health'
import { createRecord } from './records'
import { db } from './schema'

const named = (name: string, inner?: string) => Object.assign(new Error(name), { name, inner: inner ? { name: inner } : undefined })
const store = new Map<string, string>()
beforeEach(() => {
  store.clear()
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) })
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('classifyStorageError', () => {
  it.each([
    [named('QuotaExceededError'), 'quota'], [named('OpenFailedError', 'QuotaExceededError'), 'quota'],
    [named('VersionError'), 'version'], [named('DatabaseClosedError'), 'closed'],
    [named('MissingAPIError'), 'unavailable'], [named('SecurityError'), 'unavailable'], [named('InvalidStateError'), 'unavailable'],
    [new Error('weird'), 'unknown'],
  ])('%s -> %s', (e, kind) => { expect(classifyStorageError(e).kind).toBe(kind) })
  it('gives every failure a human message', () => { expect(classifyStorageError(named('QuotaExceededError')).message).toMatch(/storage/i) })
})

describe('openDatabase', () => {
  it('reports ok when the database opens', async () => { expect(await openDatabase()).toEqual({ ok: true }) })
  it('returns a classified failure instead of throwing, and does not delete anything', async () => {
    await db.open(); await createRecord<never>('tasks', { title: 't' } as never)
    db.close(); vi.spyOn(db, 'open').mockRejectedValueOnce(named('VersionError'))
    const r = await openDatabase(); expect(r).toMatchObject({ ok: false, kind: 'version' })
    await db.open(); expect(await db.tasks.count()).toBe(1)
  })
})

describe('guards and notices', () => {
  it('reports a stale connection (another tab upgraded) without reloading anything', () => {
    installDbGuards(); installDbGuards() // idempotent
    const fn = vi.fn(); const off = onStorageVersionChange(fn)
    ;(db.on as unknown as { versionchange: { fire: (e: unknown) => void } }).versionchange.fire({ newVersion: 99 })
    expect(fn).toHaveBeenCalledTimes(1); off()
  })
  it('reports a blocked upgrade', () => {
    installDbGuards(); const fn = vi.fn(); const off = onStorageBlocked(fn)
    ;(db.on as unknown as { blocked: { fire: (e: unknown) => void } }).blocked.fire({}); expect(fn).toHaveBeenCalledWith(true); off()
  })
  it('surfaces write failures from the record write path and still rethrows', async () => {
    await db.open(); const fn = vi.fn(); const off = onStorageWriteFailure(fn)
    vi.spyOn(db.syncQueue, 'add').mockRejectedValueOnce(named('QuotaExceededError'))
    await expect(createRecord<never>('tasks', { title: 't' } as never)).rejects.toThrow()
    expect(fn).toHaveBeenCalledWith(expect.objectContaining({ kind: 'quota' })); off()
    expect(() => reportWriteFailure(new Error('x'))).not.toThrow()
  })
})

describe('possible-wipe hint (best effort, never authoritative)', () => {
  const tables = ['tasks', 'settings']
  beforeEach(async () => { await db.delete(); await db.open() })
  it('is false on a brand-new device (no marker, no data)', async () => { expect(await checkPossibleWipe(tables)).toBe(false) })
  it('is true only when the marker exists but the database is empty, and never modifies data', async () => {
    refreshSeenMarker(); expect(await checkPossibleWipe(tables)).toBe(true)
    expect(await db.tasks.count()).toBe(0); expect(await db.settings.count()).toBe(0)
  })
  it('refreshes the marker and returns false when data exists', async () => {
    await createRecord<never>('tasks', { title: 't' } as never); expect(await checkPossibleWipe(tables)).toBe(false); expect(store.has('chimper:seen')).toBe(true)
  })
  it('survives an unavailable localStorage', async () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('denied') }, setItem: () => { throw new Error('denied') } })
    expect(await checkPossibleWipe(tables)).toBe(false); expect(() => refreshSeenMarker()).not.toThrow()
  })
})
