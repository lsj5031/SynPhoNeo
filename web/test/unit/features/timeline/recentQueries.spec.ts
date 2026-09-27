import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Filter } from '../../../../src/api/types'
import { SparseListEngine, type EngineOptions } from '../../../../src/features/timeline/engine'
import { makeAssets } from './fixtures'

const a: Filter = { space: 'personal', albumIds: [], personIds: [], cameraIds: [], lensIds: [], tagIds: [], ratings: [] }
const b: Filter = { ...a, ratings: [5] }

function harness(options: EngineOptions = {}) {
  let query = a
  let count = 1000
  const fetchBuckets = vi.fn(async () => [{ year: 2026, month: 1, count }])
  const fetchItems = vi.fn(async (offset: number, limit: number, _signal: AbortSignal) =>
    makeAssets((query.ratings[0] ?? query.folderId ?? 0) * 1000 + offset, limit))
  const engine = new SparseListEngine({ fetchBuckets, fetchItems, shouldAutoRetry: () => false }, options)
  engine.open(a)
  engine.onScroll(0, 500)
  return { engine, fetchBuckets, fetchItems, setCount: (value: number) => { count = value },
    switchTo: (next: Filter) => { query = next; engine.setFilter(next) } }
}
const settle = () => vi.advanceTimersByTimeAsync(100)
beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('bounded recent query reuse', () => {
  it.each([b, { ...a, folderId: 42, includeSub: false }, { ...a, q: 'holiday' }])(
    'restores coherent buckets/pages immediately without a bucket or list call: %j', async query => {
      const h = harness()
      await settle()
      const original = h.engine.getPage(0)
      h.switchTo(query)
      await settle()
      h.engine.onScroll(1000, 500)
      h.switchTo(a)
      expect(h.engine.getPage(0)).toBe(original)
      expect(h.engine.getTotalItems()).toBe(1000)
      expect(h.engine.getScrollTop()).toBe(0)
      await settle()
      expect(h.fetchBuckets).toHaveBeenCalledTimes(2)
      expect(h.fetchItems).toHaveBeenCalledTimes(2)
      h.engine.close()
    },
  )

  it('uses canonical set identities and recomputes layout at current density', async () => {
    const h = harness()
    await settle()
    h.switchTo({ ...a, ratings: [5, 3] })
    await settle()
    const page = h.engine.getPage(0)
    const oldHeight = h.engine.getTotalHeight()
    h.switchTo(a)
    h.engine.setMetrics(2, 240)
    h.switchTo({ ...a, ratings: [3, 5, 3] })
    expect(h.engine.getPage(0)).toBe(page)
    expect(h.engine.getTotalHeight()).toBeGreaterThan(oldHeight)
    await settle()
    expect(h.fetchBuckets).toHaveBeenCalledTimes(2)
    h.engine.close()
  })

  it('expires from original query start even after repeated restores or unchanged bucket refresh', async () => {
    const h = harness()
    await settle()
    h.switchTo(b)
    await settle()
    await vi.advanceTimersByTimeAsync(20_000)
    h.switchTo(a)
    await h.engine.refreshBuckets()
    await settle()
    h.switchTo(b)
    await vi.advanceTimersByTimeAsync(10_000)
    h.switchTo(a)
    expect(h.engine.getLayout()).toBeNull()
    expect(h.engine.getPage(0)).toBeUndefined()
    await settle()
    expect(h.fetchBuckets).toHaveBeenCalledTimes(4)
    h.engine.close()
  })

  it('shares maxPages across active and inactive queries, evicting history first', async () => {
    const h = harness({ maxPages: 3 })
    await settle()
    h.switchTo(b)
    await settle()
    expect(h.engine.cachedPageCount()).toBe(2)
    await h.engine.ensurePage(1)
    await h.engine.ensurePage(2)
    expect(h.engine.cachedPageCount()).toBe(3)
    expect(h.engine.cachedPages()).toEqual([0, 1, 2])
    h.switchTo(a)
    expect(h.engine.getPage(0)).toBeUndefined()
    await settle()
    expect(h.engine.cachedPageCount()).toBeLessThanOrEqual(3)
    h.engine.close()
  })

  it('limits query count, including empty result sets', async () => {
    const h = harness({ recentQueries: 2 })
    h.setCount(0)
    await settle()
    for (const rating of [1, 2, 3]) { h.switchTo({ ...a, ratings: [rating] }); await settle() }
    h.switchTo(a)
    expect(h.engine.getLayout()).toBeNull()
    await settle()
    expect(h.fetchBuckets).toHaveBeenCalledTimes(5)
    h.engine.close()
  })

  it.each(['session', 'space', 'refresh', 'close', 'error'] as const)('invalidates on %s', async cause => {
    const h = harness()
    await settle()
    h.switchTo(b)
    await settle()
    if (cause === 'session') {
      h.engine.setRecentResultsEnabled(false)
      h.engine.setRecentResultsEnabled(true)
    }
    if (cause === 'space') { h.switchTo({ ...b, space: 'shared' }); await settle() }
    if (cause === 'refresh') { h.setCount(999); await h.engine.refreshBuckets(); await settle() }
    if (cause === 'close') { h.engine.close(); h.engine.open(b) }
    if (cause === 'error') {
      h.fetchItems.mockRejectedValueOnce(new Error('expired'))
      await expect(h.engine.ensurePage(2)).rejects.toThrow('expired')
    }
    h.switchTo(a)
    expect(h.engine.getLayout()).toBeNull()
    expect(h.engine.getPage(0)).toBeUndefined()
    await settle()
    h.engine.close()
  })

  it('cancels outgoing work and rejects late results after restoring a query', async () => {
    const h = harness()
    await settle()
    const original = h.engine.getPage(0)
    let resolve!: (items: ReturnType<typeof makeAssets>) => void
    h.fetchItems.mockImplementationOnce(() => new Promise(done => { resolve = done }))
    h.switchTo(b)
    await settle()
    const signal = h.fetchItems.mock.calls.at(-1)![2]
    h.switchTo(a)
    expect(signal.aborted).toBe(true)
    resolve(makeAssets(9999, 200))
    await settle()
    expect(h.engine.getPage(0)).toBe(original)
    expect(h.engine.getPage(0)?.[0].id).toBe(0)
    h.engine.close()
  })

  it('does not archive while session reuse is disabled', async () => {
    const h = harness()
    await settle()
    h.engine.setRecentResultsEnabled(false)
    h.switchTo(b)
    await settle()
    h.switchTo(a)
    expect(h.engine.getLayout()).toBeNull()
    await settle()
    h.engine.setRecentResultsEnabled(true)
    h.switchTo(b)
    expect(h.engine.getLayout()).toBeNull()
    h.engine.close()
  })

  it('loads only missing pages from a partial snapshot', async () => {
    const h = harness()
    await settle()
    await h.engine.ensurePage(2)
    h.switchTo(b)
    await settle()
    h.switchTo(a)
    expect(h.engine.getPage(2)?.[0].id).toBe(400)
    await h.engine.ensurePage(1)
    expect(h.fetchItems.mock.calls.map(call => call[0])).toEqual([0, 400, 0, 200])
    h.engine.close()
  })

  it('can disable the experiment for a serial comparison', async () => {
    const h = harness({ recentQueries: 0 })
    await settle()
    h.switchTo(b)
    await settle()
    h.switchTo(a)
    expect(h.engine.getLayout()).toBeNull()
    await settle()
    expect(h.fetchItems).toHaveBeenCalledTimes(3)
    expect(h.fetchBuckets).toHaveBeenCalledTimes(3)
    h.engine.close()
  })
})
