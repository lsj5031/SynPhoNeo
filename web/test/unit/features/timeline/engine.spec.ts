import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Asset, Bucket, Filter } from '../../../../src/api/types'
import { computeLayout, offsetAtScrollTop, pageRangeForViewport, yAtOffset } from '../../../../src/features/timeline/layout'
import { SparseListEngine } from '../../../../src/features/timeline/engine'
import type { EngineHooks, EngineOptions } from '../../../../src/features/timeline/engine'
import { boundaryBuckets, makeAssets, seededLibraryBuckets } from './fixtures'

const fullFilter: Filter = {
  space: 'personal',
  albumIds: [],
  personIds: [],
  cameraIds: [],
  lensIds: [],
  tagIds: [],
  ratings: [],
}

function makeEngine(
  initialBuckets: Bucket[],
  itemImpl: (offset: number, limit: number, signal: AbortSignal) => Promise<Asset[]> = (offset, limit) =>
    Promise.resolve(makeAssets(offset, limit)),
  engineOptions: EngineOptions = {},
  onError?: EngineHooks['onError'],
) {
  let currentBuckets = initialBuckets
  const fetchBuckets = vi.fn(async () => currentBuckets)
  const itemCalls: { offset: number; limit: number; signal: AbortSignal }[] = []
  const fetchItems = vi.fn((offset: number, limit: number, signal: AbortSignal) => {
    itemCalls.push({ offset, limit, signal })
    return itemImpl(offset, limit, signal)
  })
  const engine = new SparseListEngine({ fetchBuckets, fetchItems, onError }, engineOptions)
  return {
    engine,
    fetchBuckets,
    fetchItems,
    itemCalls,
    setBuckets: (next: Bucket[]) => {
      currentBuckets = next
    },
  }
}

/** Drives one scroll + settle cycle (100ms) and flushes trailing microtasks. */
async function loadAt(engine: SparseListEngine, scrollTop: number, viewportHeight = 800): Promise<void> {
  engine.onScroll(scrollTop, viewportHeight)
  await vi.advanceTimersByTimeAsync(100)
  await vi.advanceTimersByTimeAsync(0)
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('initial load ordering (VAL-TL-001/002 engine side)', () => {
  it('overlaps buckets and the target page before layout arrives', async () => {
    const { engine, fetchBuckets, itemCalls } = makeEngine(seededLibraryBuckets())
    engine.open(fullFilter)
    expect(fetchBuckets).toHaveBeenCalledTimes(1)
    expect(itemCalls).toHaveLength(1)
    expect(engine.getTotalHeight()).toBe(0) // layout not applied yet
    engine.onScroll(0, 800)
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(0)
    expect(engine.getTotalHeight()).toBeGreaterThan(0)
    expect(itemCalls.length).toBeGreaterThan(0)
    expect(itemCalls[0]).toMatchObject({ offset: 0, limit: 200 })
    engine.close()
  })

  it('exposes loaded pages and total height from the precomputed layout', async () => {
    const { engine } = makeEngine(seededLibraryBuckets())
    engine.open(fullFilter)
    await loadAt(engine, 0)
    expect(engine.getLayout()?.totalItems).toBe(20000)
    expect(engine.getPage(0)).toHaveLength(200)
    engine.close()
  })
})

describe('100ms settle scheduler (PRD §6.3)', () => {
  it('loads new visible pages during sustained scrolling without waiting for a pause', async () => {
    const { engine, itemCalls } = makeEngine(seededLibraryBuckets())
    engine.open(fullFilter)
    await vi.advanceTimersByTimeAsync(0)
    itemCalls.length = 0
    for (let i = 0; i < 50; i++) {
      engine.onScroll(i * 300, 800)
      await vi.advanceTimersByTimeAsync(50)
    }
    expect(itemCalls.length).toBeGreaterThan(0)
    expect(itemCalls.some((call) => call.offset > 0)).toBe(true)
    expect(itemCalls.length).toBeLessThan(10)
    engine.close()
  })

  it('fetches page-aligned 200-item pages for viewport ±1 screen only', async () => {
    const { engine, itemCalls } = makeEngine(seededLibraryBuckets())
    engine.open(fullFilter)
    engine.onScroll(0, 800)
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(0)
    // scrollTop 0, viewport 800 → band [0, 1600] → ~10 rows ≈ 50 items → page 0 only.
    expect(itemCalls).toHaveLength(1)
    expect(itemCalls[0]).toMatchObject({ offset: 0, limit: 200 })
    engine.close()
  })

  it('loads visible pages at a deep position with bounded directional overscan', async () => {
    const { engine, itemCalls } = makeEngine(seededLibraryBuckets())
    engine.open(fullFilter)
    const layout = computeLayout(seededLibraryBuckets(), 5, 160, 2, 28) // engine defaults
    const expected = pageRangeForViewport(layout, 50_000, 1000, 1, 200)
    await loadAt(engine, 50_000, 1000)
    const offsets = itemCalls.filter((c) => c.offset !== 0).map((c) => c.offset)
    expect(offsets.length).toBe(expected.lastPage - expected.firstPage + 1)
    for (let p = expected.firstPage; p <= expected.lastPage; p++) {
      expect(offsets).toContain(p * 200)
    }
    for (const call of itemCalls) {
      expect(call.offset % 200).toBe(0)
      expect(call.limit).toBe(200)
    }
    engine.close()
  })

  it('loads pages when scrolling upward into never-fetched regions after a deep jump', async () => {
    const { engine, itemCalls } = makeEngine(seededLibraryBuckets())
    engine.open(fullFilter)
    await loadAt(engine, 200_000)
    const deepCalls = itemCalls.length
    expect(deepCalls).toBeGreaterThan(0)
    await loadAt(engine, 50_000) // far above anything cached
    expect(itemCalls.length).toBeGreaterThan(deepCalls)
    for (const call of itemCalls) expect(call.offset % 200).toBe(0)
    engine.close()
  })
})

describe('single-flight per page (VAL-TL-008 engine side, PRD §6.3)', () => {
  it('never issues two concurrent requests for the same page', async () => {
    let resolveFirst!: (assets: Asset[]) => void
    const { engine, itemCalls } = makeEngine(
      seededLibraryBuckets(),
      () =>
        new Promise<Asset[]>((resolve) => {
          resolveFirst = resolve
        }),
    )
    engine.open(fullFilter)
    engine.onScroll(0, 800)
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(0)
    expect(itemCalls).toHaveLength(1)
    engine.onScroll(0, 800) // second settle while the first request is still pending
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(0)
    expect(itemCalls).toHaveLength(1)
    resolveFirst(makeAssets(0, 200))
    await vi.advanceTimersByTimeAsync(0)
    expect(engine.getPage(0)).toHaveLength(200)
    engine.onScroll(0, 800) // now cached → still no new request
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(0)
    expect(itemCalls).toHaveLength(1)
    engine.close()
  })
})

describe('already-loaded regions are not re-fetched (VAL-TL-010 engine side)', () => {
  it('serves cached pages without new requests', async () => {
    const { engine, itemCalls } = makeEngine(seededLibraryBuckets())
    engine.open(fullFilter)
    await loadAt(engine, 0)
    const afterFirst = itemCalls.length
    expect(afterFirst).toBeGreaterThan(0)
    await loadAt(engine, 400) // same page region (offset ≈ 10)
    expect(itemCalls.length).toBe(afterFirst)
    engine.close()
  })
})

describe('page-cache cap through the engine (PRD §6.5)', () => {
  it('evicts far pages as the viewport moves on', async () => {
    const { engine } = makeEngine(seededLibraryBuckets(), (offset, limit) => Promise.resolve(makeAssets(offset, limit)), {
      pageSize: 10,
      maxPages: 3,
    })
    engine.open(fullFilter)
    await loadAt(engine, 0)
    const firstRegionPages = engine.cachedPages()
    expect(firstRegionPages.length).toBeGreaterThan(0)
    for (const scrollTop of [40_000, 80_000, 120_000]) {
      await loadAt(engine, scrollTop)
      expect(engine.cachedPages().length).toBeLessThanOrEqual(3)
    }
    for (const p of firstRegionPages) {
      expect(engine.cachedPages()).not.toContain(p)
    }
    engine.close()
  })
})

describe('filter change (PRD §5.5: abort → clear cache → re-pull buckets → scroll top)', () => {
  it('clears the old layout and leaves the result total unknown when new buckets fail', async () => {
    const onError = vi.fn()
    const fetchBuckets = vi
      .fn<EngineHooks['fetchBuckets']>()
      .mockResolvedValueOnce(seededLibraryBuckets())
      .mockRejectedValueOnce(new Error('gateway unavailable'))
    const engine = new SparseListEngine(
      {
        fetchBuckets,
        fetchItems: async () => [],
        shouldAutoRetry: () => false,
        onError,
      },
    )

    engine.open(fullFilter)
    await vi.advanceTimersByTimeAsync(0)
    expect(engine.getLayout()?.totalItems).toBe(20000)

    engine.setFilter({ ...fullFilter, ratings: [5] })
    expect(engine.getLayout()).toBeNull()
    await vi.advanceTimersByTimeAsync(0)

    expect(engine.getLayout()).toBeNull()
    expect(onError).toHaveBeenCalledOnce()
    engine.close()
  })

  it('aborts in-flight page requests, clears the cache and re-pulls buckets', async () => {
    const signals: AbortSignal[] = []
    const { engine, itemCalls, fetchBuckets } = makeEngine(
      seededLibraryBuckets(),
      (_offset, _limit, signal) => {
        signals.push(signal)
        return new Promise<Asset[]>(() => {}) // never resolves
      },
    )
    engine.open(fullFilter)
    engine.onScroll(0, 800)
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(0)
    expect(itemCalls).toHaveLength(1)
    expect(engine.getPage(0)).toBeUndefined() // request still pending

    engine.setFilter({ ...fullFilter, ratings: [5] })
    expect(signals[0].aborted).toBe(true) // real network cancellation
    expect(engine.getScrollTop()).toBe(0) // scroll-to-top rule
    expect(engine.getPage(0)).toBeUndefined() // cache cleared
    await vi.advanceTimersByTimeAsync(0)
    expect(fetchBuckets.mock.calls.length).toBeGreaterThanOrEqual(2) // buckets re-pulled

    // A post-filter page request runs on a fresh, un-aborted signal.
    engine.onScroll(0, 800)
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(0)
    expect(itemCalls.length).toBeGreaterThanOrEqual(2)
    expect(signals[1].aborted).toBe(false)
    expect(signals[1]).not.toBe(signals[0])
    engine.close()
  })
})

describe('short-page consistency path (architecture §5.1)', () => {
  it('re-pulls buckets, then re-pulls the short page', async () => {
    let pageZeroPulls = 0
    const { engine, fetchBuckets, fetchItems, itemCalls } = makeEngine(
      seededLibraryBuckets(),
      (offset, limit) => {
        if (offset === 0) {
          pageZeroPulls++
          if (pageZeroPulls === 1) return Promise.resolve(makeAssets(0, 150)) // 150 < 200 expected
        }
        return Promise.resolve(makeAssets(offset, limit))
      },
    )
    engine.open(fullFilter)
    engine.onScroll(0, 800)
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(0)

    expect(fetchBuckets).toHaveBeenCalledTimes(2) // initial + short-page re-pull
    expect(itemCalls.map((c) => c.offset)).toEqual([0, 0])
    expect(engine.getPage(0)).toHaveLength(200)
    // Bucket re-pull happened strictly between the two page pulls.
    expect(fetchBuckets.mock.invocationCallOrder[1]).toBeGreaterThan(fetchItems.mock.invocationCallOrder[0])
    expect(fetchBuckets.mock.invocationCallOrder[1]).toBeLessThan(fetchItems.mock.invocationCallOrder[1])
    engine.close()
  })

  it('accepts a short final page without re-pulling buckets', async () => {
    const { engine, fetchBuckets, itemCalls } = makeEngine(
      boundaryBuckets,
      (offset, limit) => Promise.resolve(makeAssets(offset, Math.min(limit, 25))), // last page holds 5
    )
    engine.open(fullFilter)
    engine.onScroll(0, 800)
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(0)
    expect(fetchBuckets).toHaveBeenCalledTimes(1)
    expect(itemCalls.map((c) => c.offset)).toEqual([0])
    expect(engine.getPage(0)).toHaveLength(25)
    engine.close()
  })
})

describe('bucket refresh hooks (architecture §5.1)', () => {
  it('re-pulls buckets every 60s and refetches the viewport when the total changes', async () => {
    const { engine, fetchBuckets, itemCalls, setBuckets } = makeEngine(seededLibraryBuckets())
    engine.open(fullFilter)
    await loadAt(engine, 0)
    const callsBefore = itemCalls.length
    expect(engine.getPage(0)).toHaveLength(200)

    setBuckets(seededLibraryBuckets().slice(0, 50)) // total drops → cache must clear
    await vi.advanceTimersByTimeAsync(60_000)
    expect(fetchBuckets).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(0)
    expect(itemCalls.length).toBeGreaterThan(callsBefore) // viewport re-fetched
    expect(engine.getTotalItems()).toBeLessThan(20000)
    engine.close()
  })

  it('keeps the page cache when a refresh returns unchanged buckets', async () => {
    const { engine, fetchBuckets } = makeEngine(seededLibraryBuckets())
    engine.open(fullFilter)
    await loadAt(engine, 0)
    const cached = engine.getPage(0)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(fetchBuckets).toHaveBeenCalledTimes(2)
    expect(engine.getPage(0)).toBe(cached) // same array identity → cache untouched
    engine.close()
  })

  it('keeps fresh buckets on focus and refreshes a stale active view', async () => {
    const { engine, fetchBuckets } = makeEngine(seededLibraryBuckets())
    engine.open(fullFilter)
    await vi.advanceTimersByTimeAsync(0)
    expect(fetchBuckets).toHaveBeenCalledTimes(1)
    window.dispatchEvent(new Event('focus'))
    await vi.advanceTimersByTimeAsync(0)
    expect(fetchBuckets).toHaveBeenCalledTimes(1)
    engine.setActive(false)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(fetchBuckets).toHaveBeenCalledTimes(1)
    engine.setActive(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(fetchBuckets).toHaveBeenCalledTimes(2)
    engine.close()
    window.dispatchEvent(new Event('focus'))
    await vi.advanceTimersByTimeAsync(0)
    expect(fetchBuckets).toHaveBeenCalledTimes(2) // listener removed on close
  })
})

describe('density change (PRD §6.2 anchor + §5.2 grid)', () => {
  it('recomputes the layout preserving the top item and keeps the offset-based page cache', async () => {
    const { engine, itemCalls } = makeEngine(seededLibraryBuckets())
    engine.open(fullFilter)
    await loadAt(engine, 12_345)
    const before = engine.getLayout()!
    const { offset } = offsetAtScrollTop(before, 12_345, 200)
    const anchorPage = Math.floor(offset / 200)
    expect(engine.getPage(anchorPage)).toBeDefined()

    itemCalls.length = 0
    engine.setMetrics(7, 240)
    const after = engine.getLayout()!
    expect(after.cols).toBe(7)
    expect(after.totalItems).toBe(before.totalItems)
    // The anchored scroll position places the same item at the viewport top
    // (the offset sits inside the row found at the anchor in the new layout).
    expect(engine.getScrollTop()).toBe(yAtOffset(after, offset).y)
    const atAnchor = offsetAtScrollTop(after, engine.getScrollTop(), 200).offset
    expect(atAnchor).toBeLessThanOrEqual(offset)
    expect(offset - atAnchor).toBeLessThan(after.cols)
    expect(engine.getPage(anchorPage)).toBeDefined() // global page indices survive density changes
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(0)
    engine.close()
  })
})

describe('failure surface (PRD §7.7: ONE automatic retry, then onError)', () => {
  it('auto-retries a failed page fetch exactly once, then reports via onError', async () => {
    const onError = vi.fn()
    const { engine, itemCalls } = makeEngine(
      seededLibraryBuckets(),
      () => Promise.reject(new Error('boom')),
      { retryDelayMs: 500 },
      onError,
    )
    engine.open(fullFilter)
    engine.onScroll(0, 800)
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(0)
    expect(itemCalls).toHaveLength(1)
    expect(onError).not.toHaveBeenCalled() // the automatic retry is still pending
    await vi.advanceTimersByTimeAsync(500)
    await vi.advanceTimersByTimeAsync(0)
    expect(itemCalls).toHaveLength(2) // original + the ONE automatic retry
    expect(onError).toHaveBeenCalledTimes(1) // → the UI toasts now (PRD §7.7)
    // A settle re-request after the final failure starts a fresh chain —
    // which again gets one automatic retry, never a loop without end.
    engine.onScroll(0, 800)
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(500)
    await vi.advanceTimersByTimeAsync(0)
    expect(itemCalls).toHaveLength(4) // settle re-request + its one retry
    expect(onError).toHaveBeenCalledTimes(2)
    engine.close()
  })

  it('honours shouldAutoRetry = false — gateway 503 busy stays on the silent settle path', async () => {
    const onError = vi.fn()
    const fetchBuckets = vi.fn(async () => seededLibraryBuckets())
    const fetchItems = vi.fn(() => Promise.reject<Asset[]>(new Error('busy')))
    const engine = new SparseListEngine(
      { fetchBuckets, fetchItems, shouldAutoRetry: () => false, onError },
      { retryDelayMs: 500 },
    )
    engine.open(fullFilter)
    engine.onScroll(0, 800)
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(500)
    await vi.advanceTimersByTimeAsync(0)
    expect(fetchItems).toHaveBeenCalledTimes(1) // NO automatic retry for 503
    expect(onError).toHaveBeenCalledTimes(1) // surfaced immediately (UI: silent lane)
    engine.close()
  })

  it('drops a pending automatic retry when the engine closes (logout teardown, VAL-AUTH-025)', async () => {
    const { engine, itemCalls } = makeEngine(
      seededLibraryBuckets(),
      () => Promise.reject(new Error('boom')),
      { retryDelayMs: 500 },
    )
    engine.open(fullFilter)
    engine.onScroll(0, 800)
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(0)
    expect(itemCalls).toHaveLength(1)
    engine.close() // sign-out aborts everything; the retry timer must not fire
    await vi.advanceTimersByTimeAsync(500)
    await vi.advanceTimersByTimeAsync(0)
    expect(itemCalls).toHaveLength(1)
  })

  it('auto-retries a failed bucket pull once, then reports via onError', async () => {
    const onError = vi.fn()
    const fetchBuckets = vi.fn(() => Promise.reject<Bucket[]>(new Error('no nas')))
    const fetchItems = vi.fn(async () => makeAssets(0, 200))
    const engine = new SparseListEngine(
      { fetchBuckets, fetchItems, onError },
      { retryDelayMs: 500 },
    )
    engine.open(fullFilter)
    expect(fetchBuckets).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(0)
    expect(onError).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(500)
    await vi.advanceTimersByTimeAsync(0)
    expect(fetchBuckets).toHaveBeenCalledTimes(2) // original + the ONE retry
    expect(onError).toHaveBeenCalledTimes(1)
    engine.close()
  })
})

describe('setFilter during an in-flight pull (StrictMode re-mount path)', () => {
  it('starts a fresh pull after aborting one in flight and applies its result', async () => {
    // Deferred bucket responses: neither pull settles before the re-entrant
    // setFilter — the single-flight promise must not swallow the re-pull.
    const calls: { signal: AbortSignal; resolve: (buckets: Bucket[]) => void }[] = []
    const fetchBuckets = vi.fn(
      (signal: AbortSignal) =>
        new Promise<Bucket[]>((resolve) => {
          calls.push({ signal, resolve })
        }),
    )
    const fetchItems = vi.fn(async () => makeAssets(0, 200))
    const engine = new SparseListEngine({ fetchBuckets, fetchItems })

    engine.open(fullFilter) // pull#1 pending
    engine.close() // StrictMode simulated unmount → abort pull#1
    engine.open(fullFilter) // pull#2 pending (single-flight promise = pull#2)
    engine.setFilter(fullFilter) // re-entrant path (passive-effect re-run): abort + re-pull

    expect(calls.length).toBe(2) // identical filter keeps the reopened pull
    expect(calls[0].signal.aborted).toBe(true)
    expect(calls[1].signal.aborted).toBe(false)

    calls[1].resolve(seededLibraryBuckets())
    await vi.advanceTimersByTimeAsync(0)
    expect(engine.getTotalItems()).toBe(seededLibraryBuckets().reduce((sum, b) => sum + b.count, 0))

    // The page pipeline still works on the applied layout.
    engine.onScroll(0, 800)
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(0)
    expect(fetchItems).toHaveBeenCalled()
    engine.close()
  })
})

describe('axis drag fetch discipline (PRD §5.3, VAL-AXIS-006/008/011 engine side)', () => {
  it('keeps the pipeline request-free through a 5s scrub with long holds', async () => {
    const { engine, itemCalls } = makeEngine(seededLibraryBuckets())
    engine.open(fullFilter)
    await vi.advanceTimersByTimeAsync(0) // bucket pull resolves; no scroll yet

    itemCalls.length = 0
    engine.beginDrag()
    engine.onScroll(150_000, 800)
    await vi.advanceTimersByTimeAsync(5_000) // pointer holding still mid-drag
    expect(itemCalls).toHaveLength(0)
    for (let i = 0; i < 20; i++) {
      engine.onScroll(150_000 + i * 3_000, 800)
      await vi.advanceTimersByTimeAsync(250) // far past any settle window
      expect(itemCalls).toHaveLength(0)
    }
    engine.close()
  })

  it('holds the 60s bucket refresh and its settle during the drag window', async () => {
    vi.setSystemTime(Date.now())
    const { engine, fetchBuckets, itemCalls } = makeEngine(seededLibraryBuckets())
    engine.open(fullFilter)
    await vi.advanceTimersByTimeAsync(0) // initial pull done; refresh interval ticking

    itemCalls.length = 0
    engine.beginDrag()
    engine.onScroll(100_000, 800)
    await vi.advanceTimersByTimeAsync(60_000) // the refresh tick lands mid-drag
    expect(fetchBuckets).toHaveBeenCalledTimes(1) // postponed, not fired
    expect(itemCalls).toHaveLength(0)
    engine.endDrag()
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(0)
    expect(fetchBuckets).toHaveBeenCalledTimes(1) // still no bucket request
    expect(itemCalls).toHaveLength(1) // exactly the landing viewport's top page
    engine.close()
  })

  it('after endDrag every visible landing page fires after the settle window', async () => {
    const { engine, itemCalls } = makeEngine(seededLibraryBuckets())
    engine.open(fullFilter)
    await vi.advanceTimersByTimeAsync(0)

    itemCalls.length = 0
    engine.beginDrag()
    for (let i = 0; i < 100; i++) {
      engine.onScroll(20_000 + i * 2_500, 800) // 5s of fast scrubbing
      await vi.advanceTimersByTimeAsync(50)
    }
    expect(itemCalls).toHaveLength(0)

    engine.endDrag()
    await vi.advanceTimersByTimeAsync(99)
    expect(itemCalls).toHaveLength(0) // nothing inside the settle window
    await vi.advanceTimersByTimeAsync(1)
    await vi.advanceTimersByTimeAsync(0)
    const visible = pageRangeForViewport(engine.getLayout()!, engine.getScrollTop(), 800, 0, 200)
    expect(visible.lastPage).toBeGreaterThan(visible.firstPage) // exercise the page boundary
    expect(itemCalls.map((call) => call.offset / 200)).toEqual(
      Array.from({ length: visible.lastPage - visible.firstPage + 1 }, (_, i) => visible.firstPage + i),
    )
    const topPage = offsetAtScrollTop(engine.getLayout()!, engine.getScrollTop(), 200).page
    expect(itemCalls[0]).toMatchObject({ offset: topPage * 200, limit: 200 })
    engine.close()
  })

  it('resumes the ±1-screen prefetch on scroll settles after the drag', async () => {
    const { engine, itemCalls } = makeEngine(seededLibraryBuckets())
    engine.open(fullFilter)
    await vi.advanceTimersByTimeAsync(0)
    itemCalls.length = 0
    engine.beginDrag()
    engine.onScroll(120_000, 800)
    engine.endDrag()
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(0)
    expect(itemCalls).toHaveLength(1) // drag settle: top page only

    itemCalls.length = 0
    await loadAt(engine, 160_000, 800) // a normal scroll settle, far from the landing page
    const layout = engine.getLayout()!
    const expected = pageRangeForViewport(layout, engine.getScrollTop(), 800, 1, 200)
    const pages = itemCalls.map((c) => c.offset / 200)
    expect(pages.length).toBeGreaterThanOrEqual(1)
    for (const p of pages) {
      expect(p).toBeGreaterThanOrEqual(expected.firstPage)
      expect(p).toBeLessThanOrEqual(expected.lastPage)
    }
    engine.close()
  })
})

describe('ensurePage — lightbox page loads (PRD §5.6 page-edge)', () => {
  it('resolves the cached page without a second network call', async () => {
    const { engine, itemCalls } = makeEngine(boundaryBuckets)
    engine.open(fullFilter)
    engine.onScroll(0, 800)
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(0)
    expect(itemCalls.length).toBeGreaterThan(0)
    const afterCache = itemCalls.length
    const page = await engine.ensurePage(0)
    expect(page).toEqual(engine.getPage(0))
    expect(itemCalls.length).toBe(afterCache) // cache hit — zero new calls
    engine.close()
  })

  it('fetches a missing page and coalesces concurrent callers into one request (§6.3)', async () => {
    const { engine, itemCalls } = makeEngine(boundaryBuckets)
    engine.open(fullFilter)
    await vi.advanceTimersByTimeAsync(0) // buckets only; pages unknown yet
    itemCalls.length = 0
    const [a, b] = await Promise.all([engine.ensurePage(1), engine.ensurePage(1)])
    expect(a).toEqual(b)
    expect(itemCalls).toHaveLength(1)
    expect(itemCalls[0]).toMatchObject({ offset: 200, limit: 200 })
    engine.close()
  })

  it('rejects when the page fetch fails so the lightbox can stay put', async () => {
    const { engine } = makeEngine(
      boundaryBuckets,
      () => Promise.reject(new Error('boom')),
      { retryDelayMs: 500 },
      () => {}, // onError: swallowed, the rejection still surfaces
    )
    engine.open(fullFilter)
    await vi.advanceTimersByTimeAsync(0)
    const pending = engine.ensurePage(0)
    const expectation = expect(pending).rejects.toThrow('boom') // handler first
    await vi.advanceTimersByTimeAsync(500) // the ONE automatic retry runs first
    await vi.advanceTimersByTimeAsync(0)
    await expectation
    engine.close()
  })

  it('a filter change aborts an in-flight ensurePage (VAL-CROSS-014 seam)', async () => {
    // The double must honor the signal like the real client's fetch does —
    // abort rejects the page promise, the engine maps that to [].
    const { engine, fetchItems } = makeEngine(boundaryBuckets, (_offset, _limit, signal) => {
      return new Promise<Asset[]>((resolve, reject) => {
        signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
        void resolve
      })
    })
    engine.open(fullFilter)
    await vi.advanceTimersByTimeAsync(0)
    const pending = engine.ensurePage(0)
    engine.setFilter({ ...fullFilter, q: 'x' })
    await expect(pending).resolves.toEqual([]) // aborted → empty, not a hang
    expect(fetchItems.mock.calls[0]?.[2].aborted).toBe(true)
    engine.close()
  })
})

describe('browsing performance regressions', () => {
  it('preserves the overlapped restored page through initial layout and clamps stale restores', async () => {
    let resolveBuckets!: (buckets: Bucket[]) => void
    const fetchItems = vi.fn(async (offset: number) => makeAssets(offset, 200))
    const engine = new SparseListEngine({
      fetchBuckets: () => new Promise((resolve) => { resolveBuckets = resolve }), fetchItems,
    })
    engine.open(fullFilter, 600)
    await vi.advanceTimersByTimeAsync(0)
    const page = engine.getPage(3)
    expect(page).toHaveLength(200)
    resolveBuckets(seededLibraryBuckets())
    await vi.advanceTimersByTimeAsync(0)
    expect(engine.getPage(3)).toBe(page)
    expect(fetchItems).toHaveBeenCalledTimes(1)
    expect(engine.getScrollTop()).toBeGreaterThan(0)
    engine.close()
  })

  it('skips equivalent set orders and ignored keyword conditions without clearing pages', async () => {
    const { engine, fetchBuckets } = makeEngine(seededLibraryBuckets())
    engine.open({ ...fullFilter, cameraIds: [2, 1] })
    await loadAt(engine, 0)
    const page = engine.getPage(0)
    expect(engine.setFilter({ ...fullFilter, cameraIds: [1, 2, 1] })).toBe(false)
    expect(engine.getPage(0)).toBe(page)
    expect(fetchBuckets).toHaveBeenCalledTimes(1)
    engine.setFilter({ ...fullFilter, q: 'cat', cameraIds: [2] })
    await vi.advanceTimersByTimeAsync(0)
    expect(engine.setFilter({ ...fullFilter, q: ' cat ', ratings: [5] })).toBe(false)
    expect(fetchBuckets).toHaveBeenCalledTimes(2)
    engine.close()
  })

  it('refreshes redistributed months even with an unchanged total', async () => {
    const { engine, setBuckets, itemCalls } = makeEngine([{ year: 2026, month: 9, count: 400 }, { year: 2026, month: 8, count: 400 }])
    engine.open(fullFilter)
    await loadAt(engine, 0)
    const page = engine.getPage(0)
    setBuckets([{ year: 2026, month: 9, count: 200 }, { year: 2026, month: 8, count: 600 }])
    await engine.refreshBuckets()
    await vi.advanceTimersByTimeAsync(100)
    expect(engine.getTotalItems()).toBe(800)
    expect(engine.getPage(0)).not.toBe(page)
    expect(itemCalls.filter((call) => call.offset === 0)).toHaveLength(2)
    engine.close()
  })

  it('suspends hidden-document polling and refreshes once when stale on return', async () => {
    const { engine, fetchBuckets } = makeEngine(seededLibraryBuckets())
    engine.open(fullFilter)
    await loadAt(engine, 0)
    const page = engine.getPage(0)
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(120_000)
    expect(fetchBuckets).toHaveBeenCalledTimes(1)
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(0)
    expect(fetchBuckets).toHaveBeenCalledTimes(2)
    expect(engine.getPage(0)).toBe(page)
    engine.close()
    vi.restoreAllMocks()
  })

  it('drops old page and bucket retry timers after rapid filter changes', async () => {
    let fail = true
    const fetchBuckets = vi.fn(async () => { if (fail) throw new Error('offline'); return seededLibraryBuckets() })
    const fetchItems = vi.fn(async (offset: number) => { if (fail) throw new Error('offline'); return makeAssets(offset, 200) })
    const engine = new SparseListEngine({ fetchBuckets, fetchItems }, { retryDelayMs: 500 })
    engine.open(fullFilter)
    await vi.advanceTimersByTimeAsync(0)
    engine.setFilter({ ...fullFilter, q: 'B' })
    await vi.advanceTimersByTimeAsync(0)
    fail = false
    engine.setFilter({ ...fullFilter, q: 'C' })
    await vi.advanceTimersByTimeAsync(1000)
    expect(fetchBuckets).toHaveBeenCalledTimes(3)
    expect(fetchItems).toHaveBeenCalledTimes(3)
    engine.close()
  })

  it('bounds metadata to two calls and cancels obsolete queued pages before starting them', async () => {
    const calls: { offset: number; signal: AbortSignal; resolve: (assets: Asset[]) => void }[] = []
    let resolveBuckets!: (buckets: Bucket[]) => void
    const engine = new SparseListEngine({
      fetchBuckets: () => new Promise((resolve) => { resolveBuckets = resolve }),
      fetchItems: (offset, _limit, signal) => new Promise((resolve) => { calls.push({ offset, signal, resolve }) }),
    }, { pageSize: 10 })
    engine.open(fullFilter)
    const retained = engine.ensurePage(100)
    expect(calls.map((call) => call.offset)).toEqual([0]) // bucket owns the other slot
    resolveBuckets(seededLibraryBuckets())
    await vi.advanceTimersByTimeAsync(0)
    expect(calls.map((call) => call.offset)).toEqual([0, 1000])
    engine.onScroll(0, 800)
    await vi.advanceTimersByTimeAsync(100)
    expect(calls).toHaveLength(2)
    engine.onScroll(100_000, 800)
    expect(calls[0].signal.aborted).toBe(true)
    expect(calls[1].signal.aborted).toBe(false) // explicit lightbox consumer survives
    expect(calls).toHaveLength(2) // obsolete queued viewport pages did not start
    await vi.advanceTimersByTimeAsync(100)
    expect(calls).toHaveLength(3)
    expect(calls[2].offset).toBeGreaterThan(1000)
    engine.close()
    await expect(retained).resolves.toEqual([])
  })

  it('requests a visible page before an earlier overscan page', async () => {
    const { engine, itemCalls } = makeEngine(seededLibraryBuckets())
    engine.open(fullFilter)
    await loadAt(engine, 0)
    const layout = engine.getLayout()!
    const y = yAtOffset(layout, 405).y
    engine.onScroll(y + 2000, 800) // establish upward direction without a scheduling turn
    itemCalls.length = 0
    engine.onScroll(y, 800)
    await vi.advanceTimersByTimeAsync(100)
    expect(itemCalls[0].offset).toBe(400)
    expect(itemCalls.map((call) => call.offset)).toContain(200)
    engine.close()
  })
})

it('cancels an overlapped target page for an empty result without attaching it', async () => {
  const { engine, itemCalls } = makeEngine([], () => new Promise(() => {}))
  engine.open(fullFilter, 800)
  await vi.advanceTimersByTimeAsync(0)
  expect(itemCalls).toHaveLength(1)
  expect(itemCalls[0].signal.aborted).toBe(true)
  expect(engine.cachedPages()).toEqual([])
  expect(engine.getTotalItems()).toBe(0)
  engine.close()
})

it('clamps an out-of-range remembered page and fills the valid landing viewport', async () => {
  const { engine, itemCalls } = makeEngine([{ year: 2026, month: 9, count: 250 }])
  engine.onScroll(0, 800)
  engine.open(fullFilter, 2000)
  await vi.advanceTimersByTimeAsync(100)
  expect(engine.cachedPages()).not.toContain(10)
  expect(itemCalls.map((call) => call.offset)).toContain(200)
  expect(engine.getPage(1)).toBeDefined()
  engine.close()
})

it('discards a short-page recovery continuation when the query changes', async () => {
  let resolveRefresh!: (buckets: Bucket[]) => void
  let bucketCalls = 0
  const fetchItems = vi.fn(async (offset: number) => makeAssets(offset, bucketCalls === 1 ? 100 : 200))
  const engine = new SparseListEngine({
    fetchBuckets: async () => {
      bucketCalls++
      if (bucketCalls === 2) return new Promise((resolve) => { resolveRefresh = resolve })
      return seededLibraryBuckets()
    }, fetchItems,
  })
  engine.open(fullFilter)
  await vi.advanceTimersByTimeAsync(0)
  expect(bucketCalls).toBe(2)
  engine.setFilter({ ...fullFilter, q: 'new' })
  resolveRefresh(seededLibraryBuckets())
  await vi.advanceTimersByTimeAsync(1000)
  expect(bucketCalls).toBe(3)
  expect(fetchItems).toHaveBeenCalledTimes(2)
  expect(engine.getPage(0)).toHaveLength(200)
  engine.close()
})

it('defers periodic metadata refresh while foreground pages are in flight', async () => {
  const { engine, fetchBuckets } = makeEngine(seededLibraryBuckets(), () => new Promise(() => {}))
  engine.open(fullFilter)
  await loadAt(engine, 0)
  await vi.advanceTimersByTimeAsync(60_000)
  expect(fetchBuckets).toHaveBeenCalledTimes(1)
  engine.close()
})

it('releases obsolete selected and queued speculative pages while keeping grid demand alive', async () => {
  const { engine, itemCalls } = makeEngine([{ year: 2026, month: 9, count: 2000 }], () => new Promise(() => {}), { prefetchScreens: 0 })
  engine.open(fullFilter)
  await loadAt(engine, 0)
  const grid = new AbortController()
  const gridConsumer = engine.ensurePage(0, grid.signal)
  grid.abort()
  expect(await gridConsumer).toEqual([])
  expect(itemCalls[0].signal.aborted).toBe(false)

  const selected = new AbortController()
  const first = engine.ensurePage(1, selected.signal)
  const speculative = new AbortController()
  const queued = engine.ensurePage(2, speculative.signal, false)
  expect(itemCalls.map(call => call.offset)).toEqual([0, 200])
  speculative.abort()
  selected.abort()
  expect(await queued).toEqual([])
  expect(await first).toEqual([])
  expect(itemCalls[1].signal.aborted).toBe(true)
  const next = new AbortController()
  const foreground = engine.ensurePage(3, next.signal)
  expect(itemCalls.map(call => call.offset)).toEqual([0, 200, 600])
  next.abort()
  await foreground
  expect(itemCalls[0].signal.aborted).toBe(false)
  engine.close()
})

it('one released viewer consumer does not cancel another consumer of the same page', async () => {
  let resolvePage!: (assets: Asset[]) => void
  const { engine, itemCalls } = makeEngine([{ year: 2026, month: 9, count: 800 }], (offset, limit) => offset === 200
    ? new Promise(resolve => { resolvePage = resolve }) : Promise.resolve(makeAssets(offset, limit)))
  engine.open(fullFilter)
  await loadAt(engine, 0)
  const a = new AbortController(), b = new AbortController()
  const first = engine.ensurePage(1, a.signal)
  const second = engine.ensurePage(1, b.signal)
  a.abort()
  expect(await first).toEqual([])
  expect(itemCalls.find(call => call.offset === 200)!.signal.aborted).toBe(false)
  resolvePage(makeAssets(200, 200))
  expect(await second).toHaveLength(200)
  engine.close()
})
