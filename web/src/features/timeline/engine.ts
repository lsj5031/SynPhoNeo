import type { Asset, Bucket, Filter } from '../../api/types'
import {
  PAGE_SIZE,
  anchoredScrollTop,
  computeLayout,
  offsetAtScrollTop,
  pageRangeForViewport,
  type Layout,
} from './layout'
import { PageCache } from './pageCache'

/**
 * Sparse virtual list engine — architecture §5.1. Pure TypeScript (no React):
 * the grid component later subscribes via `subscribe` + the getters and feeds
 * it scroll events; the engine owns layout math, the page cache, and every
 * fetch-scheduling rule of PRD §6.2–§6.5.
 *
 * Fetching is injected (gateway API client), which keeps unit tests on
 * transport doubles per the no-mock-DSM policy (D15).
 */

export interface EngineHooks {
  /** Pull buckets for the current filter (gateway POST /api/buckets). */
  fetchBuckets: (signal: AbortSignal) => Promise<Bucket[]>
  /** Pull one page of items (gateway POST /api/items); must honor the signal. */
  fetchItems: (offset: number, limit: number, signal: AbortSignal) => Promise<Asset[]>
  /**
   * Final failure of a bucket/page pull — after the ONE automatic retry has
   * also failed (PRD §7.7). The UI layer toasts (features/states); aborts
   * never reach here. Gateway-503 busy pulls skip the retry (silent lane,
   * §7.7) and surface here immediately.
   */
  onError?: (err: unknown) => void
  /**
   * Whether a failed pull earns its ONE automatic retry (PRD §7.7). Default:
   * always. The grid denies retries for gateway-503 (NAS busy — the scroll
   * settle owns that recovery, silently) and 401 (the re-login dialog owns
   * the dead session; no retry against it, VAL-AUTH-025).
   */
  shouldAutoRetry?: (err: unknown) => boolean
}

export interface EngineOptions {
  /** Grid density (PRD §6.1): cols = floor(availableWidth / (cell + gap)). */
  cols?: number
  cell?: number
  gap?: number
  header?: number
  /** Page size — 200 (PRD §6.3). */
  pageSize?: number
  /** Page-cache cap — 40 (PRD §6.5). */
  maxPages?: number
  /** Scroll settle before fetching — 100ms (PRD §6.3). */
  settleMs?: number
  /** Delay before the ONE automatic retry of a failed request (PRD §7.7). */
  retryDelayMs?: number
  /** Bucket refresh interval — 60s (architecture §5.1). */
  refreshMs?: number
  /** Viewport ±N screens prefetch — 1 (PRD §6.1). */
  prefetchScreens?: number
}

const DEFAULTS: Required<EngineOptions> = {
  cols: 5,
  cell: 160,
  gap: 2,
  header: 28,
  pageSize: PAGE_SIZE,
  maxPages: 40,
  settleMs: 100,
  retryDelayMs: 1_000,
  refreshMs: 60_000,
  prefetchScreens: 1,
}

interface InflightPage {
  controller: AbortController
  promise: Promise<Asset[]>
}

export class SparseListEngine {
  private readonly hooks: EngineHooks
  private readonly opts: Required<EngineOptions>
  private readonly cache: PageCache
  private readonly listeners = new Set<() => void>()

  private filter: Filter | null = null
  private buckets: Bucket[] = []
  private layout: Layout | null = null
  private scrollTop = 0
  private viewportHeight = 0
  /** Set by close(): pending automatic-retry timers resolve empty instead of fetching. */
  private closed = false

  private readonly inflight = new Map<number, InflightPage>()
  private itemAbort: AbortController | null = null
  private bucketAbort: AbortController | null = null
  private bucketPromise: Promise<void> | null = null
  /** One short-page retry per page per bucket state — prevents drift loops. */
  private readonly shortPageRetried = new Set<number>()

  private settleHandle: ReturnType<typeof setTimeout> | null = null
  private refreshHandle: ReturnType<typeof setInterval> | null = null
  /**
   * Axis-drag state (PRD §5.3): while `dragging`, every settle decision is
   * deferred (ZERO list requests mid-drag); `dragSettlePending` makes the
   * post-drag settle fetch exactly ONE page — the one at the landing
   * viewport's top (case 11: a 5s fast drag → at most 1 list request). The
   * ±1-screen prefetch resumes with the next scroll settle.
   */
  private dragging = false
  private dragSettlePending = false
  private readonly focusListener = (): void => {
    this.pullBuckets()
  }

  constructor(hooks: EngineHooks, options: EngineOptions = {}) {
    this.hooks = hooks
    this.opts = { ...DEFAULTS, ...options }
    this.cache = new PageCache(this.opts.maxPages)
  }

  // --- store surface (React: useSyncExternalStore) ---

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getLayout(): Layout | null {
    return this.layout
  }

  getTotalHeight(): number {
    return this.layout?.totalHeight ?? 0
  }

  getTotalItems(): number {
    return this.layout?.totalItems ?? 0
  }

  getPage(page: number): Asset[] | undefined {
    return this.cache.get(page)
  }

  /**
   * Loads one page for the lightbox (PRD §5.6: 翻到已加载页边缘时按 §5.2 继续
   * 拉下一页). Goes through the SHARED page cache and the one-in-flight-per-
   * page rule (§6.3) — the grid and the lightbox see the same pages, and a
   * filter change aborts the load like any other page request (VAL-CROSS-014).
   * Resolves [] when aborted; rejects on load failure so the caller stays put.
   */
  ensurePage(page: number): Promise<Asset[]> {
    return this.requestPage(page)
  }

  getScrollTop(): number {
    return this.scrollTop
  }

  getViewportHeight(): number {
    return this.viewportHeight
  }

  cachedPages(): number[] {
    return [...this.cache.keys()]
  }

  // --- lifecycle ---

  /** Opens the view: filter change path + 60s refresh interval + focus hook. */
  open(filter: Filter): void {
    this.closed = false
    this.setFilter(filter)
    if (this.refreshHandle === null) {
      this.refreshHandle = setInterval(() => {
        // A drag window stays request-free (VAL-AXIS-006): the periodic
        // refresh waits for the next tick — a 5s drag merely defers it.
        if (!this.dragging) this.pullBuckets()
      }, this.opts.refreshMs)
    }
    if (typeof window !== 'undefined') window.addEventListener('focus', this.focusListener)
  }

  close(): void {
    this.closed = true
    if (this.refreshHandle !== null) {
      clearInterval(this.refreshHandle)
      this.refreshHandle = null
    }
    if (typeof window !== 'undefined') window.removeEventListener('focus', this.focusListener)
    this.clearSettle()
    this.dragging = false
    this.dragSettlePending = false
    this.itemAbort?.abort()
    this.itemAbort = null
    this.bucketAbort?.abort()
    this.bucketAbort = null
    this.inflight.clear()
  }

  // --- inputs ---

  /**
   * Filter change (PRD §5.5): abort all in-flight requests, clear the page
   * cache, re-pull buckets, scroll to top.
   */
  setFilter(filter: Filter): void {
    this.filter = filter
    this.scrollTop = 0
    this.cache.clear()
    this.itemAbort?.abort()
    this.itemAbort = null
    this.bucketAbort?.abort()
    this.bucketAbort = null
    // The aborted pull's single-flight promise is dead (its result is
    // discarded on abort) — drop it so this re-pull actually starts a fresh
    // request instead of awaiting a promise that will never apply.
    this.bucketPromise = null
    this.inflight.clear()
    this.shortPageRetried.clear()
    this.clearSettle()
    this.notify()
    this.pullBuckets()
  }

  /**
   * Scroll/viewport update. Never fetches directly — schedules the 100ms
   * settle (§6.3), so continuous scrolling keeps postponing the decision.
   * During an axis drag the settle is held until endDrag.
   */
  onScroll(scrollTop: number, viewportHeight: number): void {
    this.scrollTop = scrollTop
    this.viewportHeight = viewportHeight
    if (this.layout) {
      const { offset } = offsetAtScrollTop(this.layout, scrollTop, this.opts.pageSize)
      this.cache.setViewportPage(Math.floor(offset / this.opts.pageSize))
    }
    if (!this.dragging) this.scheduleSettle(this.opts.settleMs)
  }

  /**
   * Axis drag started (PRD §5.3): the grid scrolls by direct scrollTop writes
   * only — no page fetch may start until the release.
   */
  beginDrag(): void {
    this.dragging = true
    this.clearSettle()
  }

  /**
   * Axis drag released: schedule the settle so the landing viewport fetches
   * ~100ms later (VAL-AXIS-011: no request inside the settle window).
   */
  endDrag(): void {
    this.dragging = false
    this.dragSettlePending = true
    this.scheduleSettle(this.opts.settleMs)
  }

  /**
   * Density or width change (PRD §6.2 last line): recompute the layout
   * keeping the current top item's global offset, then refill the viewport.
   * Page indexes are global, so the cache stays valid.
   */
  setMetrics(cols: number, cell: number = this.opts.cell): void {
    this.opts.cols = cols
    this.opts.cell = cell
    const prev = this.layout
    if (!prev) return
    this.layout = computeLayout(this.buckets, cols, cell, this.opts.gap, this.opts.header)
    this.scrollTop = anchoredScrollTop(prev, this.layout, this.scrollTop)
    this.notify()
    this.scheduleSettle(0)
  }

  /**
   * Bucket refresh — 60s interval, window focus, and the short-page path all
   * funnel here (single-flight per filter). Unchanged totals keep the page
   * cache; a total change clears it and refetches the current viewport.
   */
  refreshBuckets(): Promise<void> {
    if (!this.filter) return Promise.resolve()
    if (this.bucketPromise) return this.bucketPromise
    const controller = new AbortController()
    this.bucketAbort = controller
    const filterAtStart = this.filter
    const promise = this.hooks
      .fetchBuckets(controller.signal)
      .catch((err: unknown) => {
        if (!controller.signal.aborted) throw err
      })
      .then((buckets) => {
        if (buckets && filterAtStart === this.filter && !controller.signal.aborted) {
          this.applyBuckets(buckets)
        }
      })
      .finally(() => {
        if (this.bucketPromise === promise) this.bucketPromise = null
        if (this.bucketAbort === controller) this.bucketAbort = null
      })
    this.bucketPromise = promise
    return promise
  }

  // --- internals ---

  private pullBuckets(isAutoRetry = false): void {
    this.refreshBuckets().catch((err: unknown) => {
      // ONE automatic retry per failed pull (PRD §7.7) — aborts never land
      // here (refreshBuckets swallows them).
      if (!isAutoRetry && this.hooks.shouldAutoRetry?.(err) !== false) {
        setTimeout(() => {
          if (!this.closed) this.pullBuckets(true)
        }, this.opts.retryDelayMs)
        return
      }
      this.hooks.onError?.(err)
    })
  }

  /**
   * Manual retry surface (the toast's 重试 link, PRD §7.7): re-pull buckets
   * AND refetch every missing page in the current viewport band. Loaded
   * content and the scroll position are untouched.
   */
  refillViewport(): void {
    if (this.closed) return
    this.pullBuckets()
    this.scheduleSettle(0)
  }

  private applyBuckets(buckets: Bucket[]): void {
    const prev = this.layout
    this.buckets = buckets
    this.layout = computeLayout(buckets, this.opts.cols, this.opts.cell, this.opts.gap, this.opts.header)
    if (prev) {
      // Keep the user anchored even when a refresh shifts earlier months.
      this.scrollTop = anchoredScrollTop(prev, this.layout, this.scrollTop)
    }
    if (!prev || prev.totalItems !== this.layout.totalItems) {
      // Total change → stale page data (§5.1): drop everything in flight.
      this.cache.clear()
      this.itemAbort?.abort()
      this.itemAbort = null
      this.inflight.clear()
      this.shortPageRetried.clear()
    }
    this.notify()
    this.scheduleSettle(0)
  }

  private scheduleSettle(delay: number): void {
    if (this.dragging) return // axis drag in progress: fetches wait for endDrag
    this.clearSettle()
    this.settleHandle = setTimeout(() => {
      this.settleHandle = null
      this.fetchViewport()
    }, delay)
  }

  private clearSettle(): void {
    if (this.settleHandle !== null) {
      clearTimeout(this.settleHandle)
      this.settleHandle = null
    }
  }

  /** 100ms after the last scroll: request every missing page in the ±1-screen band. */
  private fetchViewport(): void {
    const layout = this.layout
    if (!layout || !this.filter || layout.totalItems === 0) return
    if (this.dragSettlePending) {
      // Case 11: a fast 5s axis drag produces at most ONE list request — the
      // page at the landing viewport's top. The ±1-screen prefetch resumes on
      // the next scroll settle.
      this.dragSettlePending = false
      const { page } = offsetAtScrollTop(layout, this.scrollTop, this.opts.pageSize)
      if (!this.cache.has(page)) this.requestPage(page).catch(() => {}) // surfaced via onError
      return
    }
    const { firstPage, lastPage } = pageRangeForViewport(
      layout,
      this.scrollTop,
      this.viewportHeight,
      this.opts.prefetchScreens,
      this.opts.pageSize,
    )
    for (let page = firstPage; page <= lastPage; page++) {
      if (this.cache.has(page)) continue
      this.requestPage(page).catch(() => {}) // already surfaced via onError
    }
  }

  /** One in-flight request per page (§6.3): concurrent callers share the promise. */
  private requestPage(page: number, isAutoRetry = false): Promise<Asset[]> {
    const cached = this.cache.get(page)
    if (cached) return Promise.resolve(cached)
    const pending = this.inflight.get(page)
    if (pending) return pending.promise

    const controller = this.itemAbort ?? (this.itemAbort = new AbortController())
    const promise = this.hooks
      .fetchItems(page * this.opts.pageSize, this.opts.pageSize, controller.signal)
      .then((assets) => {
        if (this.inflight.get(page)?.promise === promise) this.inflight.delete(page)
        if (controller.signal.aborted) return []
        this.cache.set(page, assets)
        this.checkShortPage(page, assets)
        this.notify()
        return assets
      })
      .catch((err: unknown) => {
        if (this.inflight.get(page)?.promise === promise) this.inflight.delete(page)
        if (controller.signal.aborted) return []
        // ONE automatic retry per failed request (PRD §7.7); the retry's own
        // failure falls through to onError → the failure toast.
        if (!isAutoRetry && this.hooks.shouldAutoRetry?.(err) !== false) {
          return this.scheduleAutoRetry(page)
        }
        this.hooks.onError?.(err)
        throw err
      })
    this.inflight.set(page, { controller, promise })
    return promise
  }

  /** The ONE automatic retry (PRD §7.7), after a short beat. */
  private scheduleAutoRetry(page: number): Promise<Asset[]> {
    return new Promise<Asset[]>((resolve, reject) => {
      setTimeout(() => {
        if (this.closed) {
          resolve([]) // teardown (logout/unmount) — no request after close
          return
        }
        this.requestPage(page, true).then(resolve, reject)
      }, this.opts.retryDelayMs)
    })
  }

  /**
   * Short page (architecture §5.1): fewer items than the layout promises on a
   * non-final page means bucket drift — re-pull the bucket, then re-pull that
   * page. A short final page is the normal end of the list.
   */
  private checkShortPage(page: number, assets: Asset[]): void {
    const layout = this.layout
    if (!layout) return
    const start = page * this.opts.pageSize
    const expected = Math.min(this.opts.pageSize, layout.totalItems - start)
    if (expected <= 0 || assets.length >= expected) return
    if (this.shortPageRetried.has(page)) return
    this.shortPageRetried.add(page)
    this.refreshBuckets()
      .catch(() => {}) // surfaced via onError; the page re-pull still runs
      .then(() => {
        if (!this.filter) return
        this.cache.delete(page)
        return this.requestPage(page).catch(() => {})
      })
  }

  private notify(): void {
    for (const listener of this.listeners) listener()
  }
}
