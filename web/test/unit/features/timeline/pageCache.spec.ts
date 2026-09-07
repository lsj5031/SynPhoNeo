import { describe, expect, it } from 'vitest'
import { PageCache } from '../../../../src/features/timeline/pageCache'
import { makeAssets } from './fixtures'

const page = (p: number) => makeAssets(p * 200, 200)

describe('PageCache — 40-page cap and eviction (VAL-TL-023)', () => {
  it('holds at most 40 pages by default', () => {
    const cache = new PageCache()
    for (let p = 0; p < 45; p++) cache.set(p, page(p))
    expect(cache.size).toBe(40)
  })

  it('evicts the farthest-from-viewport page on overflow', () => {
    const cache = new PageCache()
    cache.setViewportPage(35)
    for (let p = 0; p < 40; p++) cache.set(p, page(p))
    cache.set(41, page(41)) // overflow: farthest from viewport 35 is page 0 (distance 35)
    expect(cache.size).toBe(40)
    expect(cache.has(0)).toBe(false)
    expect(cache.has(1)).toBe(true)
    expect(cache.has(41)).toBe(true)
  })

  it('breaks distance ties by evicting the lower page (behind the viewport first)', () => {
    const cache = new PageCache()
    cache.setViewportPage(20)
    for (let p = 0; p < 40; p++) cache.set(p, page(p))
    cache.set(40, page(40)) // page 0 and page 40 are both at distance 20 → page 0 goes
    expect(cache.has(0)).toBe(false)
    expect(cache.has(40)).toBe(true)
    expect(cache.size).toBe(40)
  })

  it('follows the viewport: pages far behind get evicted first after a move', () => {
    const cache = new PageCache()
    cache.setViewportPage(0)
    for (let p = 0; p < 40; p++) cache.set(p, page(p))
    cache.setViewportPage(39)
    cache.set(40, page(40)) // farthest from viewport 39 is page 0 (distance 39)
    expect(cache.has(0)).toBe(false)
    expect(cache.has(1)).toBe(true)
    expect(cache.size).toBe(40)
  })

  it('honors a custom cap', () => {
    const cache = new PageCache(3)
    cache.setViewportPage(12)
    for (const p of [10, 11, 12, 13]) cache.set(p, page(p))
    expect(cache.size).toBe(3)
    expect(cache.has(10)).toBe(false) // farthest from viewport 12
    expect(cache.has(13)).toBe(true)
  })

  it('stores and returns the exact page arrays', () => {
    const cache = new PageCache(4)
    const assets = page(3)
    cache.set(3, assets)
    expect(cache.get(3)).toBe(assets)
    expect(cache.has(3)).toBe(true)
    expect(cache.has(4)).toBe(false)
    expect([...cache.keys()]).toContain(3)
  })

  it('clears atomically', () => {
    const cache = new PageCache()
    for (let p = 0; p < 10; p++) cache.set(p, page(p))
    cache.clear()
    expect(cache.size).toBe(0)
    expect(cache.has(0)).toBe(false)
  })
})
