import { emptyFacets } from '../../src/mapping/facets.js'
import { describe, expect, it, vi } from 'vitest'
import { normalizeFilter } from '../../src/officialFilter.js'
import { BucketCache, FacetCache, ThumbCache, type ThumbBytes } from '../../src/caches.js'

/**
 * D33 thumb-byte LRU unit matrix (perf-budget-followup): byte-bounded
 * eviction, LRU touch order, disabled-at-0, single-flight coalescing, and
 * failure-not-cached. The route-level integration (second request → zero NAS
 * calls, byte-identical) lives in test/integration/media.nas.spec.ts
 * (VAL-GW-012).
 */

const bytes = (n: number, fill = 1): ThumbBytes => ({
  body: Buffer.alloc(n, fill),
  contentType: 'image/jpeg',
})

describe('ThumbCache (D33)', () => {
  it('caches successes: the second getOrLoad returns the SAME bytes without re-running the loader', async () => {
    const cache = new ThumbCache(1024)
    let loads = 0
    const first = await cache.getOrLoad('a:sm:k1', async () => {
      loads += 1
      return bytes(10, 7)
    })
    const second = await cache.getOrLoad('a:sm:k1', async () => {
      loads += 1
      return bytes(10, 9)
    })
    expect(loads).toBe(1)
    expect(second.body[0]).toBe(7)
    expect(Buffer.compare(first.body, second.body)).toBe(0)
    expect(cache.sizeBytes()).toBe(10)
  })

  it('evicts oldest-inserted until the byte bound fits; a hit refreshes recency', async () => {
    const cache = new ThumbCache(30)
    await cache.getOrLoad('k1', async () => bytes(10))
    await cache.getOrLoad('k2', async () => bytes(10))
    // Touch k1 so k2 becomes the LRU victim.
    expect(cache.get('k1')).toBeDefined()
    await cache.getOrLoad('k3', async () => bytes(15))
    // k2 (oldest untouched) must be gone; k1 (touched) and k3 survive.
    expect(cache.get('k2')).toBeUndefined()
    expect(cache.get('k1')).toBeDefined()
    expect(cache.get('k3')).toBeDefined()
    expect(cache.sizeBytes()).toBe(25)
  })

  it('maxBytes = 0 disables caching: the loader runs every time', async () => {
    const cache = new ThumbCache(0)
    let loads = 0
    const load = async (): Promise<ThumbBytes> => {
      loads += 1
      return bytes(10)
    }
    await cache.getOrLoad('k', load)
    await cache.getOrLoad('k', load)
    expect(loads).toBe(2)
    expect(cache.sizeBytes()).toBe(0)
  })

  it('coalesces concurrent identical misses into ONE loader run', async () => {
    const cache = new ThumbCache(1024)
    let loads = 0
    const results = await Promise.all([
      cache.getOrLoad('k', async () => {
        loads += 1
        return bytes(10, 3)
      }),
      cache.getOrLoad('k', async () => {
        loads += 1
        return bytes(10, 4)
      }),
    ])
    expect(loads).toBe(1)
    expect(results[0].body[0]).toBe(3)
    expect(results[1].body[0]).toBe(3)
  })

  it('never caches failures: a throwing loader is retried on the next call', async () => {
    const cache = new ThumbCache(1024)
    let attempts = 0
    const failing = async (): Promise<ThumbBytes> => {
      attempts += 1
      throw new Error('nas envelope')
    }
    await expect(cache.getOrLoad('k', failing)).rejects.toThrowError('nas envelope')
    await expect(cache.getOrLoad('k', failing)).rejects.toThrowError('nas envelope')
    expect(attempts).toBe(2)
    expect(cache.sizeBytes()).toBe(0)
    // Recovery: a later success is cached normally.
    const ok = await cache.getOrLoad('k', async () => bytes(10))
    expect(ok.body.length).toBe(10)
    expect(cache.sizeBytes()).toBe(10)
  })

  it('clear() restores the cold-cache state', async () => {
    const cache = new ThumbCache(1024)
    await cache.getOrLoad('k', async () => bytes(10))
    cache.clear()
    expect(cache.sizeBytes()).toBe(0)
    expect(cache.get('k')).toBeUndefined()
  })
})

it('never retains a thumbnail larger than its budget or evicts useful entries for it', async () => {
  const cache = new ThumbCache(20)
  await cache.getOrLoad('small', async () => bytes(10))
  expect((await cache.getOrLoad('oversized', async () => bytes(30))).body.length).toBe(30)
  expect(cache.sizeBytes()).toBe(10)
  expect(cache.get('oversized')).toBeUndefined()
  expect(cache.get('small')).toBeDefined()
})

it('keeps shared loads alive for remaining consumers and discards abandoned late results', async () => {
  const cache = new ThumbCache(20)
  const first = new AbortController()
  const second = new AbortController()
  let upstream: AbortSignal | undefined
  let complete!: (value: ThumbBytes) => void
  const loader = (signal: AbortSignal): Promise<ThumbBytes> => {
    upstream = signal
    return new Promise(resolve => { complete = resolve })
  }
  const a = cache.getOrLoad('k', loader, first.signal)
  const b = cache.getOrLoad('k', loader, second.signal)
  await Promise.resolve()
  first.abort()
  await expect(a).rejects.toMatchObject({ name: 'AbortError' })
  expect(upstream?.aborted).toBe(false)
  complete(bytes(10))
  await expect(b).resolves.toMatchObject({ body: Buffer.alloc(10, 1) })
  const last = new AbortController()
  const abandoned = cache.getOrLoad('new', loader, last.signal)
  await Promise.resolve()
  last.abort()
  await expect(abandoned).rejects.toMatchObject({ name: 'AbortError' })
  expect(upstream?.aborted).toBe(true)
  const staleComplete = complete
  const replacement = cache.getOrLoad('new', loader)
  await Promise.resolve()
  staleComplete(bytes(5))
  complete(bytes(8))
  await replacement
  expect(cache.get('new')?.body.length).toBe(8)
  expect(cache.sizeBytes()).toBe(18)
})


it('canonicalizes set order, duplicates, day boundaries and keyword-ignored fields', () => {
  const key = (filter: unknown) => BucketCache.key('ns', normalizeFilter(filter))
  expect(key({ personIds: [3, 1, 3], to: 86400 })).toBe(key({ personIds: [1, 3], to: 86499 }))
  expect(key({ q: ' cat ', personIds: [1] })).toBe(key({ q: 'cat', cameraIds: [2] }))
  expect(key({ space: 'shared', q: 'cat' })).not.toBe(key({ q: 'cat' }))
})


describe('FacetCache bounded namespace retention', () => {
  it('bounds account churn at 256 entries by default', () => {
    const cache = new FacetCache(60_000)
    for (let i = 0; i < 1000; i++) {
      cache.set(FacetCache.key(`account-${i}`, 'personal'), emptyFacets())
      expect(cache.size).toBeLessThanOrEqual(256)
    }
    expect(cache.size).toBe(256)
    expect(cache.get(FacetCache.key('account-743', 'personal'))).toBeUndefined()
    expect(cache.get(FacetCache.key('account-744', 'personal'))).toBeDefined()
    expect(cache.get(FacetCache.key('account-999', 'personal'))).toBeDefined()
  })

  it('refreshes LRU on reads and replacement without exceeding the entry cap', () => {
    const cache = new FacetCache(60_000, undefined, 2)
    const first = emptyFacets()
    cache.set('first', first)
    cache.set('second', emptyFacets())
    expect(cache.get('first')).toBe(first)
    cache.set('third', emptyFacets())
    expect(cache.get('second')).toBeUndefined()
    expect(cache.size).toBe(2)
    const replacement = emptyFacets()
    cache.set('first', replacement)
    cache.set('fourth', emptyFacets())
    expect(cache.get('third')).toBeUndefined()
    expect(cache.get('first')).toBe(replacement)
    expect(cache.size).toBe(2)
  })

  it('prunes unused expired namespaces on insertion before evicting live entries', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    try {
      const cache = new FacetCache(100, undefined, 3)
      cache.set('expired-but-recently-read', emptyFacets())
      cache.set('expired-never-read-again', emptyFacets())
      vi.advanceTimersByTime(50)
      cache.set('live', emptyFacets())
      cache.get('expired-but-recently-read') // LRU touch must not extend TTL.
      vi.advanceTimersByTime(51)
      cache.set('new', emptyFacets())
      // Neither expired namespace was read after expiry; insertion pruned both.
      expect(cache.size).toBe(2)
      expect(cache.get('live')).toBeDefined()
      expect(cache.get('new')).toBeDefined()
    } finally { vi.useRealTimers() }
  })
})
