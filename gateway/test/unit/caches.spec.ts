import { describe, expect, it } from 'vitest'
import { ThumbCache, type ThumbBytes } from '../../src/caches.js'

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
