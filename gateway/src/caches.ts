import type { Bucket, Facets, Filter, Space } from './dto.js'

/**
 * Gateway caches (PRD §6.4): facets 10 min (FACET_TTL) keyed by space;
 * buckets in-memory keyed by Filter with single-flight coalescing of
 * concurrent identical requests (VAL-GW-016/030). Lists are NEVER cached —
 * every /api/items call hits the NAS.
 */

export class FacetCache {
  private entries = new Map<Space, { value: Facets; expires: number }>()
  private inFlight = new Map<Space, Promise<Facets>>()

  constructor(private readonly ttlMs: number) {}

  get(space: 'personal' | 'shared'): Facets | undefined {
    const entry = this.entries.get(space)
    if (entry === undefined) return undefined
    if (Date.now() > entry.expires) {
      this.entries.delete(space)
      return undefined
    }
    return entry.value
  }

  set(space: 'personal' | 'shared', value: Facets): void {
    this.entries.set(space, { value, expires: Date.now() + this.ttlMs })
  }

  /**
   * Cached facets, or joins an identical in-flight load, or runs `loader`
   * exactly once per space — concurrent cache misses coalesce into a single
   * NAS `Search.Filter list` call (single-flight, misc-gateway-nits #4;
   * log-provable like the bucket cache, VAL-GW-030).
   */
  async getOrLoad(space: 'personal' | 'shared', loader: () => Promise<Facets>): Promise<Facets> {
    const hit = this.get(space)
    if (hit !== undefined) return hit
    const pending = this.inFlight.get(space)
    if (pending !== undefined) return pending
    const promise = loader()
      .then((value) => {
        this.set(space, value)
        return value
      })
      .finally(() => {
        this.inFlight.delete(space)
      })
    this.inFlight.set(space, promise)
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

  /** Canonical cache key: the normalized Filter (space + every condition). */
  static key(filter: Filter): string {
    return JSON.stringify(filter)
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
