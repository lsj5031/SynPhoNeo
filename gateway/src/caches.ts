import { SharedFlight } from './sharedFlight.js'
import { normalizeFilter, officialFilterParams, isKeywordMode, keywordSearchParams } from './officialFilter.js'
import type { LoggerLike } from './log.js'
import type { Bucket, Facets, Filter, Space } from './dto.js'

/**
 * Gateway caches (PRD §6.4): facets 10 min (FACET_TTL) keyed by session
 * namespace + space; buckets in-memory keyed by session namespace + Filter
 * with single-flight coalescing of concurrent identical requests
 * (VAL-GW-016/030). Lists are NEVER cached — every /api/items call hits the
 * NAS. Thumb BYTES are cached in a bounded LRU (D33) — see ThumbCache.
 *
 * Every key is namespaced by the session (audit issue 2): one authenticated
 * account must never read another account's cached data, including facets and
 * bucket counts for the same space/filter.
 */

export class FacetCache {
  private entries = new Map<string, { value: Facets; expires: number }>()
  private inFlight = new SharedFlight<Facets>()

  constructor(
    private readonly ttlMs: number,
    private readonly logger?: LoggerLike,
    private readonly maxEntries = 256,
  ) {}

  get size(): number { return this.entries.size }

  /** Session-scoped facet key: namespace + space. */
  static key(cacheNs: string, space: Space): string {
    return `${cacheNs}:${space}`
  }

  get(key: string): Facets | undefined {
    const entry = this.entries.get(key)
    if (entry === undefined) return undefined
    if (Date.now() > entry.expires) {
      this.entries.delete(key)
      return undefined
    }
    this.entries.delete(key)
    this.entries.set(key, entry)
    return entry.value
  }

  set(key: string, value: Facets): void {
    const now = Date.now()
    // Old namespaces may never be read again. Prune them on insertion so
    // expired entries cannot displace live ones during account churn.
    for (const [entryKey, entry] of this.entries) {
      if (now > entry.expires) this.entries.delete(entryKey)
    }
    if (this.maxEntries <= 0) return
    this.entries.delete(key)
    this.entries.set(key, { value, expires: now + this.ttlMs })
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value
      if (oldest === undefined) break
      this.entries.delete(oldest)
    }
  }

  /**
   * Cached facets, or joins an identical in-flight load, or runs `loader`
   * exactly once per key — concurrent cache misses coalesce into a single
   * NAS `Search.Filter list` call (single-flight, misc-gateway-nits #4;
   * log-provable like the bucket cache, VAL-GW-030).
   */
  async getOrLoad(key: string, loader: (signal: AbortSignal) => Promise<Facets>, signal?: AbortSignal): Promise<Facets> {
    const started = performance.now()
    signal?.throwIfAborted()
    const hit = this.get(key)
    this.logger?.info({ cache: 'facets', entries: this.entries.size, result: hit !== undefined ? 'hit' : this.inFlight.has(key) ? 'shared' : 'miss' }, 'gateway.cache')
    if (hit !== undefined) return hit
    return this.inFlight.run(key, async shared => {
      const value = await loader(shared)
      shared.throwIfAborted()
      this.set(key, value)
      return value
    }, signal).finally(() => {
      this.logger?.info({ cache: 'facets', cacheWaitMs: Math.round(performance.now() - started), cancelled: signal?.aborted ?? false }, 'gateway.cache.wait')
    })
  }
}

export class BucketCache {
  private cache = new Map<string, { value: Bucket[]; expires: number }>()
  private inFlight = new SharedFlight<Bucket[]>()

  constructor(
    private readonly maxEntries = 50,
    private readonly ttlMs = 30_000,
    private readonly logger?: LoggerLike,
  ) {}

  /**
   * Canonical cache key: session namespace + the normalized Filter (space +
   * every condition). The namespace keeps two accounts' identical filters
   * apart (audit issue 2).
   */
  static key(cacheNs: string, filter: Filter): string {
    const normalized = normalizeFilter(filter)
    return `${cacheNs}:${normalized.space}:${JSON.stringify(isKeywordMode(normalized)
      ? keywordSearchParams(normalized) : officialFilterParams(normalized))}`
  }

  /**
   * Returns the cached buckets, joins an identical in-flight load, or runs
   * `loader` exactly once per key — concurrent identical callers share the
   * single NAS call (single-flight, VAL-GW-030).
   *
   * Entries expire after the TTL (default 30s): the frontend re-pulls buckets
   * every 60s precisely to observe library changes (new imports, PRD §5.2) —
   * an unbounded cache would serve a stale snapshot forever and make the
   * refresh dead code (VAL-TL-012).
   */
  async run(key: string, loader: (signal: AbortSignal) => Promise<Bucket[]>, signal?: AbortSignal): Promise<Bucket[]> {
    const started = performance.now()
    signal?.throwIfAborted()
    const hit = this.cache.get(key)
    const fresh = hit !== undefined && Date.now() <= hit.expires
    this.logger?.info({ cache: 'buckets', result: fresh ? 'hit' : this.inFlight.has(key) ? 'shared' : 'miss' }, 'gateway.cache')
    if (fresh) return hit.value
    this.cache.delete(key)
    return this.inFlight.run(key, async shared => {
      const buckets = await loader(shared)
      shared.throwIfAborted()
      this.cache.set(key, { value: buckets, expires: Date.now() + this.ttlMs })
      if (this.cache.size > this.maxEntries) {
        const oldest = this.cache.keys().next().value
        if (oldest !== undefined) this.cache.delete(oldest)
      }
      return buckets
    }, signal).finally(() => {
      this.logger?.info({ cache: 'buckets', cacheWaitMs: Math.round(performance.now() - started), cancelled: signal?.aborted ?? false }, 'gateway.cache.wait')
    })
  }
}

/** Validated image bytes worth of one thumb answer (D33: only successes are cached). */
export interface ThumbBytes {
  body: Buffer
  contentType: string
}

/**
 * Byte-bounded LRU cache of NAS thumbnail bytes (D33, perf-budget-followup):
 * a cold-browser-cache first viewport needs ~77 `Thumbnail get` round trips
 * that this NAS serves at ~100–300 ms each through the ≤8-thumb semaphore —
 * a 3.3–5.0 s floor that breached VAL-PERF-001/005/006. Cache hits serve from
 * memory with ZERO NAS calls and hold no semaphore.
 *
 * Key is `itemId:size:cacheKey` (route order already validated the cacheKey
 * against the AssetSideCache): a regenerated thumbnail gets a new DSM
 * cache_key → the old entry becomes unreachable → same invalidation contract
 * as the browser-facing `immutable` header, no TTL needed.
 *
 * Bounded by BYTES (`maxBytes`; evict oldest-inserted until it fits — Map
 * preserves insertion order, re-insert on hit for LRU). `maxBytes = 0`
 * disables caching entirely (loader always runs). Concurrent identical
 * misses coalesce into one loader (single-flight, like BucketCache).
 */
export class ThumbCache {
  private entries = new Map<string, ThumbBytes>()
  private inFlight = new SharedFlight<ThumbBytes>()
  private bytes = 0

  constructor(private readonly maxBytes: number, private readonly logger?: LoggerLike) {}

  get(key: string): ThumbBytes | undefined {
    const hit = this.entries.get(key)
    if (hit === undefined) return undefined
    // LRU touch: re-insert to move the entry to the newest position.
    this.entries.delete(key)
    this.entries.set(key, hit)
    return hit
  }

  private set(key: string, value: ThumbBytes): void {
    const size = value.body.length
    if (size > this.maxBytes || this.maxBytes <= 0) return
    this.bytes -= this.entries.get(key)?.body.length ?? 0
    this.entries.delete(key)
    this.entries.set(key, value)
    this.bytes += size
    while (this.bytes > this.maxBytes || this.entries.size > 6000) {
      const oldest = this.entries.keys().next().value
      if (oldest === undefined) break
      const evicted = this.entries.get(oldest)
      this.entries.delete(oldest)
      this.bytes -= evicted?.body.length ?? 0
    }
  }

  /** Current occupied byte count (tests/observability). */
  sizeBytes(): number {
    return this.bytes
  }

  /** Drops every entry (tests: establish the cold-cache state a run targets). */
  clear(): void {
    this.entries.clear()
    this.bytes = 0
  }

  /**
   * Cached bytes, a joined identical in-flight load, or `loader` run exactly
   * once per key. Only the loader's SUCCESS reaches the cache — failures
   * (NAS error envelopes, non-image answers) throw and are retried next call.
   */
  async getOrLoad(key: string, loader: (signal: AbortSignal) => Promise<ThumbBytes>, signal?: AbortSignal): Promise<ThumbBytes> {
    const started = performance.now()
    signal?.throwIfAborted()
    const hit = this.get(key)
    this.logger?.info({ cache: 'thumb', result: hit !== undefined ? 'hit' : this.inFlight.has(key) ? 'shared' : 'miss', bytes: this.bytes }, 'gateway.cache')
    if (hit !== undefined) return hit
    return this.inFlight.run(key, async shared => {
      const value = await loader(shared)
      shared.throwIfAborted()
      this.set(key, value)
      return value
    }, signal).finally(() => {
      this.logger?.info({ cache: 'thumb', cacheWaitMs: Math.round(performance.now() - started), cancelled: signal?.aborted ?? false }, 'gateway.cache.wait')
    })
  }
}
