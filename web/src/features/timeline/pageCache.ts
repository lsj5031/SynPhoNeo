import type { Asset } from '../../api/types'

/**
 * Page cache — PRD §6.5: at most 40 pages (8000 items of metadata), overflow
 * evicts the page farthest from the viewport. Keys are global page indexes
 * (offset / pageSize), so the cache survives density changes unchanged.
 * Distance ties evict the lower (behind-the-viewport) page first.
 */
export class PageCache {
  private readonly pages = new Map<number, Asset[]>()
  private viewportPage = 0

  constructor(private readonly maxPages = 40) {}

  /** Reference point for eviction distance; updated as the viewport moves. */
  setViewportPage(page: number): void {
    this.viewportPage = page
  }

  get(page: number): Asset[] | undefined {
    return this.pages.get(page)
  }

  has(page: number): boolean {
    return this.pages.has(page)
  }

  set(page: number, assets: Asset[]): void {
    this.pages.set(page, assets)
    while (this.pages.size > this.maxPages) this.evictFarthest()
  }

  delete(page: number): void {
    this.pages.delete(page)
  }

  clear(): void {
    this.pages.clear()
  }

  get size(): number {
    return this.pages.size
  }

  keys(): IterableIterator<number> {
    return this.pages.keys()
  }

  private evictFarthest(): void {
    let worst: number | null = null
    let worstDistance = -1
    for (const page of this.pages.keys()) {
      const distance = Math.abs(page - this.viewportPage)
      if (distance > worstDistance || (distance === worstDistance && worst !== null && page < worst)) {
        worstDistance = distance
        worst = page
      }
    }
    if (worst !== null) this.pages.delete(worst)
  }
}
