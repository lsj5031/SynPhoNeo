import type { Asset, Bucket, Filter } from '../../api/types'
import {
  PAGE_SIZE,
  anchoredScrollTop,
  computeLayout,
  offsetAtScrollTop,
  pageRangeForViewport,
  yAtOffset,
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
  /** A bucket or item request succeeded. */
  onSuccess?: () => void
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
  /** Ordinary scroll scheduling interval and axis release delay — 100ms. */
  settleMs?: number
  /** Delay before the ONE automatic retry of a failed request (PRD §7.7). */
  retryDelayMs?: number
  /** Bucket refresh interval — 60s (architecture §5.1). */
  refreshMs?: number
  /** Viewport ±N screens prefetch — 1 (PRD §6.1). */
  prefetchScreens?: number
  /** Recent query snapshots; share maxPages with the active result. 0 disables. */
  recentQueries?: number
  /** Absolute reuse window from query start; bucket refresh cannot extend it. */
  recentQueryMs?: number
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
  recentQueries: 3,
  recentQueryMs: 30_000,
}

/** Effective query identity: selections are sets; keyword ignores conditions. */
export function filterKey(filter: Filter): string {
  const q = filter.q?.trim()
  if (q) return JSON.stringify({ space: filter.space, q })
  return JSON.stringify({
    space: filter.space, from: filter.from, to: filter.to,
    folderId: filter.folderId, includeSub: filter.includeSub ?? true, itemType: filter.itemType,
    ...Object.fromEntries(['albumIds', 'personIds', 'cameraIds', 'lensIds', 'tagIds', 'ratings'].map(
      (key) => [key, [...new Set(filter[key as 'albumIds'])].sort((a, b) => a - b)],
    )),
  })
}

interface RecentResult {
  buckets: Bucket[]
  cache: PageCache
  expiresAt: number
  lastFresh: number
}

interface InflightPage {
  controller: AbortController
  promise: Promise<Asset[]>
  /** An explicit lightbox consumer keeps the load alive across viewport changes. */
  retained: boolean
  consumers: Map<AbortSignal, boolean>
}

interface MetadataTask {
  signal: AbortSignal
  priority: number
  start: () => void
}

export class SparseListEngine {
  private readonly hooks: EngineHooks
  private readonly opts: Required<EngineOptions>
  private cache: PageCache
  private readonly recent = new Map<string, RecentResult>()
  private resultExpiresAt = -Infinity
  private recentEnabled = true
  private readonly listeners = new Set<() => void>()
  private filter: Filter | null = null
  private key: string | null = null
  private buckets: Bucket[] = []
  private layout: Layout | null = null
  private scrollTop = 0
  private viewportHeight = 0
  private closed = false
  private active = true
  private generation = 0
  private lastFresh = -Infinity
  private initialOffset = 0
  private direction = 1
  private readonly inflight = new Map<number, InflightPage>()
  private bucketAbort: AbortController | null = null
  private bucketPromise: Promise<void> | null = null
  private readonly shortPageRetried = new Set<number>()
  private readonly retryCancels = new Set<() => void>()
  private readonly queue: MetadataTask[] = []
  private running = 0
  private cancelling = false
  private readonly failedPages = new Set<number>()
  private settleHandle: ReturnType<typeof setTimeout> | null = null
  private refreshHandle: ReturnType<typeof setInterval> | null = null
  private dragging = false
  private dragSettlePending = false
  private readonly focusListener = (): void => { this.resumeIfDue() }
  private readonly visibilityListener = (): void => {
    if (this.canFetch()) this.resumeIfDue()
    else this.cancelWork()
  }

  constructor(hooks: EngineHooks, options: EngineOptions = {}) {
    this.hooks = hooks
    this.opts = { ...DEFAULTS, ...options }
    this.cache = new PageCache(this.opts.maxPages)
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  getLayout(): Layout | null { return this.layout }
  getTotalHeight(): number { return this.layout?.totalHeight ?? 0 }
  getTotalItems(): number { return this.layout?.totalItems ?? 0 }
  getPage(page: number): Asset[] | undefined { return this.cache.get(page) }
  getScrollTop(): number { return this.scrollTop }
  getViewportHeight(): number { return this.viewportHeight }
  cachedPages(): number[] { return [...this.cache.keys()] }
  /** Total retained metadata pages, including inactive queries. */
  cachedPageCount(): number {
    return this.cache.size + [...this.recent.values()].reduce((sum, result) => sum + result.cache.size, 0)
  }

  /** Invalidate history and prevent current pre-auth metadata being archived. */
  clearRecentResults(): void {
    this.recent.clear()
    this.resultExpiresAt = -Infinity
  }

  /** Session owners disable history during login/expiry; active browsing is preserved. */
  setRecentResultsEnabled(enabled: boolean): void {
    this.recentEnabled = enabled
    if (!enabled) this.clearRecentResults()
  }

  /** Shared with lightbox. Abort resolves []; final load failure rejects. */
  ensurePage(page: number, signal?: AbortSignal, selected = true): Promise<Asset[]> {
    if (signal?.aborted) return Promise.resolve([])
    const promise = this.requestPage(page, !signal)
    const pending = this.inflight.get(page)
    if (!signal || !pending) return promise
    pending.consumers.set(signal, selected)
    this.cancelObsolete(this.desiredPages())
    return new Promise((resolve, reject) => {
      const release = () => {
        pending.consumers.delete(signal)
        this.cancelObsolete(this.desiredPages())
        resolve([])
      }
      signal.addEventListener('abort', release, { once: true })
      void promise.then(resolve, reject).finally(() => {
        signal.removeEventListener('abort', release)
        pending.consumers.delete(signal)
      })
    })
  }

  open(filter: Filter, initialOffset = 0): void {
    const reopening = this.closed
    this.closed = false
    this.initialOffset = Math.max(0, initialOffset)
    if (reopening && this.key === filterKey(filter)) this.resumeIfDue()
    else this.setFilter(filter)
    if (this.refreshHandle === null) {
      this.refreshHandle = setInterval(() => this.resumeIfDue(), this.opts.refreshMs)
    }
    if (typeof window !== 'undefined') window.addEventListener('focus', this.focusListener)
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this.visibilityListener)
  }

  close(): void {
    this.closed = true
    if (this.refreshHandle !== null) clearInterval(this.refreshHandle)
    this.refreshHandle = null
    if (typeof window !== 'undefined') window.removeEventListener('focus', this.focusListener)
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.visibilityListener)
    this.cancelWork()
    this.clearRecentResults()
    this.dragging = false
    this.dragSettlePending = false
  }

  /** Retain layout, pages, anchor and freshness while pausing all network work. */
  setActive(active: boolean): void {
    if (active === this.active) return
    this.active = active
    if (active) this.resumeIfDue()
    else this.cancelWork()
  }

  setFilter(filter: Filter): boolean {
    const key = filterKey(filter)
    if (this.key === key) return false
    const first = this.key === null
    this.pruneRecent()
    // Engine ownership is session-local; never retain results across spaces.
    if (this.filter?.space !== filter.space) this.clearRecentResults()
    const restored = this.recent.get(key)
    this.recent.delete(key)
    // A pending refresh or failed/short page may indicate a changing library.
    const reusable = this.recentEnabled && this.key !== null && this.layout !== null && this.bucketPromise === null &&
      this.failedPages.size === 0 && this.shortPageRetried.size === 0 && Date.now() < this.resultExpiresAt
    this.cancelWork()
    if (reusable && this.opts.recentQueries > 0) {
      this.recent.set(this.key!, { buckets: this.buckets, cache: this.cache, expiresAt: this.resultExpiresAt, lastFresh: this.lastFresh })
    }
    this.filter = filter
    this.key = key
    if (!first) this.initialOffset = 0
    this.scrollTop = 0
    this.buckets = restored?.buckets ?? []
    this.layout = restored ? computeLayout(this.buckets, this.opts.cols, this.opts.cell, this.opts.gap, this.opts.header) : null
    this.lastFresh = restored?.lastFresh ?? -Infinity
    this.resultExpiresAt = this.recentEnabled
      ? restored?.expiresAt ?? Date.now() + Math.min(this.opts.recentQueryMs, this.opts.refreshMs)
      : -Infinity
    this.cache = restored?.cache ?? new PageCache(this.opts.maxPages)
    this.cache.setViewportPage(0)
    this.shortPageRetried.clear()
    this.pruneRecent()
    this.notify()
    if (restored) this.scheduleSettle(0)
    else this.startInitial()
    return true
  }

  /** Old query snapshots yield their budget before active viewport pages do. */
  private pruneRecent(): void {
    for (const [key, result] of this.recent) {
      if (Date.now() >= result.expiresAt) this.recent.delete(key)
    }
    while (this.recent.size > this.opts.recentQueries ||
      (this.recent.size > 0 && this.cachedPageCount() > this.opts.maxPages)) {
      this.recent.delete(this.recent.keys().next().value!)
    }
  }

  onScroll(scrollTop: number, viewportHeight: number): void {
    if (scrollTop !== this.scrollTop) this.direction = scrollTop > this.scrollTop ? 1 : -1
    this.failedPages.clear()
    this.scrollTop = scrollTop
    this.viewportHeight = viewportHeight
    if (this.layout) {
      const { page } = offsetAtScrollTop(this.layout, scrollTop, this.opts.pageSize)
      this.cache.setViewportPage(page)
      this.cancelObsolete(this.desiredPages())
    }
    // A throttle, not a trailing debounce: continuous scrolling gets a turn.
    this.scheduleSettle(this.opts.settleMs)
  }

  beginDrag(): void {
    this.dragging = true
    this.cancelWork()
  }
  endDrag(): void {
    this.dragging = false
    this.dragSettlePending = true
    this.scheduleSettle(this.opts.settleMs)
  }

  setMetrics(cols: number, cell: number = this.opts.cell): void {
    if (cols === this.opts.cols && cell === this.opts.cell) return
    this.opts.cols = cols
    this.opts.cell = cell
    const prev = this.layout
    if (!prev) return
    this.layout = computeLayout(this.buckets, cols, cell, this.opts.gap, this.opts.header)
    this.scrollTop = anchoredScrollTop(prev, this.layout, this.scrollTop)
    this.notify()
    this.scheduleSettle(0)
  }

  refreshBuckets(): Promise<void> {
    if (!this.filter || !this.canFetch()) return Promise.resolve()
    if (this.bucketPromise) return this.bucketPromise
    const controller = new AbortController()
    const generation = this.generation
    this.bucketAbort = controller
    const promise = this.metadata(() => this.hooks.fetchBuckets(controller.signal), controller.signal, 0)
      .then((buckets) => {
        if (generation !== this.generation || controller.signal.aborted) return
        this.lastFresh = Date.now()
        this.applyBuckets(buckets)
        this.hooks.onSuccess?.()
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) {
          this.clearRecentResults()
          throw err
        }
      })
      .finally(() => {
        if (this.bucketPromise === promise) this.bucketPromise = null
        if (this.bucketAbort === controller) this.bucketAbort = null
      })
    this.bucketPromise = promise
    return promise
  }

  refillViewport(): void {
    if (!this.canFetch()) return
    this.failedPages.clear()
    this.clearRecentResults()
    this.pullBuckets()
    this.scheduleSettle(0)
  }

  private canFetch(): boolean {
    return !this.closed && this.active && !this.dragging &&
      (typeof document === 'undefined' || document.visibilityState !== 'hidden')
  }

  private startInitial(): void {
    if (!this.canFetch() || !this.filter) return
    // Independent requests overlap, sharing the two-slot metadata budget.
    this.pullBuckets()
    const page = Math.floor(this.initialOffset / this.opts.pageSize)
    if (!this.failedPages.has(page)) void this.requestPage(page).catch(() => {})
  }

  private resumeIfDue(): void {
    this.pruneRecent()
    if (!this.canFetch() || !this.filter) return
    if (this.layout === null) this.startInitial()
    else {
      if (Date.now() - this.lastFresh >= this.opts.refreshMs && this.inflight.size === 0 && this.settleHandle === null) this.pullBuckets()
      this.scheduleSettle(0)
    }
  }

  private cancelWork(): void {
    this.cancelling = true
    this.generation++
    this.failedPages.clear()
    this.clearSettle()
    this.bucketAbort?.abort()
    this.bucketAbort = null
    this.bucketPromise = null
    for (const page of this.inflight.values()) page.controller.abort()
    this.inflight.clear()
    for (const cancel of this.retryCancels) cancel()
    this.retryCancels.clear()
    this.cancelling = false
    this.drain()
  }

  private pullBuckets(isAutoRetry = false): void {
    const generation = this.generation
    this.refreshBuckets().catch((err: unknown) => {
      if (generation !== this.generation || !this.canFetch()) return
      if (!isAutoRetry && this.hooks.shouldAutoRetry?.(err) !== false) {
        void this.retryDelay().then((ready) => {
          if (ready && generation === this.generation && this.canFetch()) this.pullBuckets(true)
        })
      } else this.hooks.onError?.(err)
    })
  }

  private applyBuckets(buckets: Bucket[]): void {
    const prev = this.layout
    const changed = prev !== null && JSON.stringify(this.buckets) !== JSON.stringify(buckets)
    this.buckets = buckets
    this.layout = computeLayout(buckets, this.opts.cols, this.opts.cell, this.opts.gap, this.opts.header)
    if (prev) this.scrollTop = anchoredScrollTop(prev, this.layout, this.scrollTop)
    else if (this.initialOffset > 0 && this.layout.totalItems > 0) {
      this.initialOffset = Math.min(this.initialOffset, this.layout.totalItems - 1)
      this.scrollTop = yAtOffset(this.layout, this.initialOffset).y
    }
    if (changed) {
      this.clearRecentResults()
      // Equal totals can still move offsets between months.
      this.cancelling = true
      this.generation++
      this.failedPages.clear()
      for (const page of this.inflight.values()) page.controller.abort()
      this.inflight.clear()
      for (const cancel of this.retryCancels) cancel()
      this.retryCancels.clear()
      this.cache.clear()
      this.shortPageRetried.clear()
      this.cancelling = false
      this.drain()
    }
    this.cancelling = true
    const pages = Math.ceil(this.layout.totalItems / this.opts.pageSize)
    for (const [page, pending] of this.inflight) {
      if (page >= pages) { pending.controller.abort(); this.inflight.delete(page) }
    }
    this.cancelling = false
    this.drain()
    for (const page of this.cache.keys()) {
      if (page >= pages) this.cache.delete(page)
      else this.checkShortPage(page, this.cache.get(page)!)
    }
    this.notify()
    this.scheduleSettle(0)
  }

  private scheduleSettle(delay: number): void {
    if (!this.canFetch() || this.settleHandle !== null) return
    this.settleHandle = setTimeout(() => {
      this.settleHandle = null
      this.fetchViewport()
    }, delay)
  }
  private clearSettle(): void {
    if (this.settleHandle !== null) clearTimeout(this.settleHandle)
    this.settleHandle = null
  }

  /** Visible pages first, followed by at most one directional overscan page. */
  private desiredPages(visibleOnly = false): number[] {
    if (!this.layout || this.layout.totalItems === 0 || this.viewportHeight <= 0) return []
    const visible = pageRangeForViewport(this.layout, this.scrollTop, this.viewportHeight, 0, this.opts.pageSize)
    const pages: number[] = []
    for (let p = visible.firstPage; p <= visible.lastPage; p++) pages.push(p)
    if (!visibleOnly && this.opts.prefetchScreens > 0) {
      const band = pageRangeForViewport(this.layout, this.scrollTop, this.viewportHeight, this.opts.prefetchScreens, this.opts.pageSize)
      const next = this.direction > 0 ? visible.lastPage + 1 : visible.firstPage - 1
      if (next >= band.firstPage && next <= band.lastPage) pages.push(next)
    }
    return pages
  }

  private cancelObsolete(wanted: number[]): void {
    this.cancelling = true
    for (const [page, pending] of this.inflight) {
      const initial = this.viewportHeight <= 0 && page === Math.floor(this.initialOffset / this.opts.pageSize)
      if (!initial && !pending.retained && pending.consumers.size === 0 && !wanted.includes(page)) {
        pending.controller.abort()
        this.inflight.delete(page)
      }
    }
    const visible = this.desiredPages(true)
    for (const task of this.queue) {
      for (const [page, pending] of this.inflight) {
        if (pending.controller.signal === task.signal) task.priority = pending.retained || [...pending.consumers.values()].some(Boolean) || visible.includes(page) ? 1 : 2
      }
    }
    this.cancelling = false
    this.drain()
  }

  private fetchViewport(): void {
    if (!this.canFetch()) return
    const landing = this.dragSettlePending
    this.dragSettlePending = false
    const wanted = this.desiredPages(landing)
    this.cancelObsolete(wanted)
    for (const page of wanted) {
      if (!this.failedPages.has(page)) void this.requestPage(page).catch(() => {})
    }
    // Fill every visible page at release; speculative work gets a later turn.
    if (landing) this.scheduleSettle(this.opts.settleMs)
  }

  private requestPage(page: number, retained = false): Promise<Asset[]> {
    if (!this.canFetch() || !this.filter || !Number.isInteger(page) || page < 0) return Promise.resolve([])
    const cached = this.cache.get(page)
    if (cached) return Promise.resolve(cached)
    const pending = this.inflight.get(page)
    if (pending) {
      pending.retained ||= retained
      if (retained) {
        const task = this.queue.find((entry) => entry.signal === pending.controller.signal)
        if (task) task.priority = 1
      }
      return pending.promise
    }
    const controller = new AbortController()
    const generation = this.generation
    const current = () => generation === this.generation && !controller.signal.aborted && this.canFetch()
    const pull = async (retry = false): Promise<Asset[]> => {
      try {
        const assets = await this.metadata(
          () => this.hooks.fetchItems(page * this.opts.pageSize, this.opts.pageSize, controller.signal),
          controller.signal, retained || this.desiredPages(true).includes(page) ? 1 : 2,
        )
        if (!current()) return []
        this.cache.set(page, assets)
        this.pruneRecent()
        this.notify()
        this.hooks.onSuccess?.()
        return assets
      } catch (err) {
        if (!current()) return []
        this.clearRecentResults()
        if (!retry && this.hooks.shouldAutoRetry?.(err) !== false) {
          const ready = await this.retryDelay(controller.signal)
          return ready && current() ? pull(true) : []
        }
        this.failedPages.add(page)
        this.hooks.onError?.(err)
        throw err
      }
    }
    const promise = pull().finally(() => {
      if (this.inflight.get(page)?.promise === promise) this.inflight.delete(page)
    }).then((assets) => {
      if (current()) this.checkShortPage(page, assets)
      return assets
    })
    this.inflight.set(page, { controller, promise, retained, consumers: new Map() })
    return promise
  }

  private retryDelay(signal?: AbortSignal): Promise<boolean> {
    return new Promise((resolve) => {
      const finish = (ready: boolean) => {
        clearTimeout(timer)
        this.retryCancels.delete(cancel)
        signal?.removeEventListener('abort', cancel)
        resolve(ready)
      }
      const cancel = () => finish(false)
      const timer = setTimeout(() => finish(true), this.opts.retryDelayMs)
      this.retryCancels.add(cancel)
      signal?.addEventListener('abort', cancel, { once: true })
      if (signal?.aborted) cancel()
    })
  }

  private checkShortPage(page: number, assets: Asset[]): void {
    if (!this.layout || !this.canFetch()) return
    const expected = Math.min(this.opts.pageSize, this.layout.totalItems - page * this.opts.pageSize)
    if (expected <= 0 || assets.length >= expected || this.shortPageRetried.has(page)) return
    this.shortPageRetried.add(page)
    const generation = this.generation
    // Wait for the initial bucket promise to release its single-flight slot.
    void (this.bucketPromise ?? Promise.resolve()).then(() => {
      if (generation === this.generation && this.canFetch()) return this.refreshBuckets()
    }).catch(() => {}).then(() => {
      if (generation !== this.generation || !this.canFetch()) return
      this.cache.delete(page)
      void this.requestPage(page).catch(() => {})
    })
  }

  /** Buckets/count plus pages share two slots. Aborted queued work never starts. */
  private metadata<T>(run: () => Promise<T>, signal: AbortSignal, priority: number): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      let started = false
      let finished = false
      const finish = (error: unknown, value?: T) => {
        if (finished) return
        finished = true
        signal.removeEventListener('abort', abort)
        const index = this.queue.indexOf(task)
        if (index >= 0) this.queue.splice(index, 1)
        if (started) this.running--
        if (error) reject(error)
        else resolve(value as T)
        this.drain()
      }
      const abort = () => finish(new DOMException('Aborted', 'AbortError'))
      const task: MetadataTask = { signal, priority, start: () => {
        if (signal.aborted) { abort(); return }
        started = true
        this.running++
        try { run().then((value) => finish(null, value), (err: unknown) => finish(err)) }
        catch (err) { finish(err) }
      } }
      if (signal.aborted) { abort(); return }
      signal.addEventListener('abort', abort, { once: true })
      this.queue.push(task)
      this.drain()
    })
  }
  private drain(): void {
    if (this.cancelling || !this.canFetch()) return
    this.queue.sort((a, b) => a.priority - b.priority)
    while (this.running < 2 && this.queue.length > 0) this.queue.shift()!.start()
  }
  private notify(): void { for (const listener of this.listeners) listener() }
}
