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
  private inFlight = new Map<string, Promise<Facets>>()

  constructor(private readonly ttlMs: number) {}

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
    return entry.value
  }

  set(key: string, value: Facets): void {
    this.entries.set(key, { value, expires: Date.now() + this.ttlMs })
  }

  /**
   * Cached facets, or joins an identical in-flight load, or runs `loader`
   * exactly once per key — concurrent cache misses coalesce into a single
   * NAS `Search.Filter list` call (single-flight, misc-gateway-nits #4;
   * log-provable like the bucket cache, VAL-GW-030).
   */
  async getOrLoad(key: string, loader: () => Promise<Facets>): Promise<Facets> {
    const hit = this.get(key)
    if (hit !== undefined) return hit
    const pending = this.inFlight.get(key)
    if (pending !== undefined) return pending
    const promise = loader()
      .then((value) => {
        this.set(key, value)
        return value
      })
      .finally(() => {
        this.inFlight.delete(key)
      })
    this.inFlight.set(key, promise)
    return promise
  }
}

export class BucketCache {
  private cache = new Map<string, { value: Bucket[]; expires: number }>()
  private inFlight = new Map<string, Promise<Bucket[]>>()

  constructor(
    private readonly maxEntries = 50,
    private readonly ttlMs = 30_000,
  ) {}

  /**
   * Canonical cache key: session namespace + the normalized Filter (space +
   * every condition). The namespace keeps two accounts' identical filters
   * apart (audit issue 2).
   */
  static key(cacheNs: string, filter: Filter): string {
    return `${cacheNs}:${JSON.stringify(filter)}`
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
  async run(key: string, loader: () => Promise<Bucket[]>): Promise<Bucket[]> {
    const hit = this.cache.get(key)
    if (hit !== undefined) {
      if (Date.now() <= hit.expires) return hit.value
      this.cache.delete(key)
    }
    const pending = this.inFlight.get(key)
    if (pending !== undefined) return pending

    const promise = loader()
      .then((buckets) => {
        this.cache.set(key, { value: buckets, expires: Date.now() + this.ttlMs })
        if (this.cache.size > this.maxEntries) {
          // Map preserves insertion order — drop the oldest filter key.
          const oldest = this.cache.keys().next().value
          if (oldest !== undefined) this.cache.delete(oldest)
        }
        return buckets
      })
      .finally(() => {
        this.inFlight.delete(key)
      })
    this.inFlight.set(key, promise)
    return promise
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
  private inFlight = new Map<string, Promise<ThumbBytes>>()
  private bytes = 0

  constructor(private readonly maxBytes: number) {}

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
    this.entries.set(key, value)
    this.bytes += size
    while (this.bytes > this.maxBytes && this.entries.size > 1) {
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
  async getOrLoad(key: string, loader: () => Promise<ThumbBytes>): Promise<ThumbBytes> {
    if (this.maxBytes <= 0) return loader()
    const hit = this.get(key)
    if (hit !== undefined) return hit
    const pending = this.inFlight.get(key)
    if (pending !== undefined) return pending
    const promise = loader()
      .then((value) => {
        this.set(key, value)
        return value
      })
      .finally(() => {
        this.inFlight.delete(key)
      })
    this.inFlight.set(key, promise)
    return promise
  }
}
