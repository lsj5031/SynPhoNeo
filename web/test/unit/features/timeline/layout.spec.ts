import { describe, expect, it } from 'vitest'
import {
  PAGE_SIZE,
  anchoredScrollTop,
  computeLayout,
  offsetAtScrollTop,
  pageRangeForViewport,
  yAtOffset,
} from '../../../../src/features/timeline/layout'
import { boundaryBuckets, seededLibraryBuckets } from './fixtures'

const COLS = 5
const CELL = 160
const GAP = 2
const HEADER = 28

describe('computeLayout (PRD §6.2 arrays)', () => {
  it('precomputes rows/height/top/prefix/totalHeight exactly for boundary months, partial rows and empty buckets', () => {
    const layout = computeLayout(boundaryBuckets, COLS, CELL, GAP, HEADER)
    expect(layout.buckets).toEqual(boundaryBuckets)
    expect(layout.rows).toEqual([2, 1, 0, 3])
    expect(layout.height).toEqual([352, 190, 28, 514])
    expect(layout.top).toEqual([0, 352, 542, 570])
    expect(layout.prefix).toEqual([0, 7, 12, 12])
    expect(layout.totalHeight).toBe(1084)
    expect(layout.totalItems).toBe(25)
  })

  it('produces an empty layout for empty bucket input', () => {
    const layout = computeLayout([], COLS, CELL, GAP, HEADER)
    expect(layout.rows).toEqual([])
    expect(layout.top).toEqual([])
    expect(layout.totalHeight).toBe(0)
    expect(layout.totalItems).toBe(0)
  })

  it('keeps every array consistent with the §6.2 formulas on the 20k distribution', () => {
    const layout = computeLayout(seededLibraryBuckets(), COLS, CELL, GAP, HEADER)
    let topSum = 0
    let itemSum = 0
    for (let k = 0; k < layout.buckets.length; k++) {
      expect(layout.top[k]).toBe(topSum)
      expect(layout.prefix[k]).toBe(itemSum)
      expect(layout.rows[k]).toBe(Math.ceil(layout.buckets[k].count / COLS))
      expect(layout.height[k]).toBe(HEADER + layout.rows[k] * (CELL + GAP))
      topSum += layout.height[k]
      itemSum += layout.buckets[k].count
    }
    expect(topSum).toBe(layout.totalHeight)
    expect(itemSum).toBe(layout.totalItems)
    expect(itemSum).toBe(20000)
  })
})

describe('month-boundary offset mapping', () => {
  it('maps the first item of every bucket exactly to top[k] + header (boundary fixture)', () => {
    const layout = computeLayout(boundaryBuckets, COLS, CELL, GAP, HEADER)
    for (let k = 0; k < layout.buckets.length; k++) {
      if (layout.buckets[k].count === 0) continue
      const { y, bucketIndex } = yAtOffset(layout, layout.prefix[k])
      expect(bucketIndex).toBe(k)
      expect(y).toBe(layout.top[k] + HEADER)
    }
  })

  it('maps the first item of every bucket exactly to top[k] + header (20k distribution)', () => {
    const layout = computeLayout(seededLibraryBuckets(), COLS, CELL, GAP, HEADER)
    for (let k = 0; k < layout.buckets.length; k++) {
      const { y, bucketIndex } = yAtOffset(layout, layout.prefix[k])
      expect(bucketIndex).toBe(k)
      expect(y).toBe(layout.top[k] + HEADER)
    }
  })

  it('maps the item before a boundary into the previous bucket and skips empty buckets', () => {
    const layout = computeLayout(boundaryBuckets, COLS, CELL, GAP, HEADER)
    // offset 6 = last item of 2023-12 (7 items), offset 7 = first of 2024-01
    expect(yAtOffset(layout, 6).bucketIndex).toBe(0)
    expect(yAtOffset(layout, 6).y).toBe(28 + 1 * (CELL + GAP))
    expect(yAtOffset(layout, 7).bucketIndex).toBe(1)
    expect(yAtOffset(layout, 7).y).toBe(layout.top[1] + HEADER)
    // offset 12 = first item of 2024-03; the empty 2024-02 bucket owns no offsets
    expect(yAtOffset(layout, 12).bucketIndex).toBe(3)
    expect(yAtOffset(layout, 12).y).toBe(layout.top[3] + HEADER)
  })
})

describe('scrollTop→offset→y round-trip at multiple densities', () => {
  const densities = [
    { name: '120px cells', cols: 13, cell: 120 },
    { name: '160px cells', cols: 10, cell: 160 },
    { name: '240px cells', cols: 7, cell: 240 },
  ]

  for (const d of densities) {
    it(`round-trips scrollTop→offset→y at ${d.name} density across the 20k distribution`, () => {
      const layout = computeLayout(seededLibraryBuckets(), d.cols, d.cell, GAP, HEADER)
      const points: number[] = [0, layout.totalHeight - 1]
      for (let k = 0; k < layout.top.length; k++) {
        points.push(layout.top[k], layout.top[k] + HEADER, layout.top[k] + layout.height[k] - 1)
      }
      // Deterministic PRNG (mulberry32) spread over the whole timeline.
      let s = 0x9e3779b9
      for (let i = 0; i < 500; i++) {
        s = (s + 0x6d2b79f5) | 0
        let t = Math.imul(s ^ (s >>> 15), 1 | s)
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
        points.push(Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * layout.totalHeight))
      }
      for (const scrollTop of points) {
        const { offset } = offsetAtScrollTop(layout, scrollTop, PAGE_SIZE)
        const { y } = yAtOffset(layout, offset)
        expect(y).toBeGreaterThanOrEqual(0)
        expect(y).toBeLessThan(layout.totalHeight)
        expect(offsetAtScrollTop(layout, y, PAGE_SIZE).offset).toBe(offset)
      }
    })

    it(`maps every sampled offset to the top of its own row at ${d.name} density`, () => {
      const layout = computeLayout(seededLibraryBuckets(), d.cols, d.cell, GAP, HEADER)
      for (let o = 0; o < layout.totalItems; o += 37) {
        const { y, bucketIndex } = yAtOffset(layout, o)
        const row = Math.floor((o - layout.prefix[bucketIndex]) / d.cols)
        expect(y).toBe(layout.top[bucketIndex] + HEADER + row * (d.cell + GAP))
      }
    })
  }

  it('reports the page index as floor(offset / 200) per PRD §6.2', () => {
    const layout = computeLayout(seededLibraryBuckets(), COLS, CELL, GAP, HEADER)
    const { offset, page } = offsetAtScrollTop(layout, 30_000, PAGE_SIZE)
    expect(page).toBe(Math.floor(offset / 200))
    expect(page).toBeLessThanOrEqual(Math.floor((layout.totalItems - 1) / 200))
  })
})

describe('anchor preservation on density change', () => {
  /**
   * PRD §6.2: the first viewport item's global offset must not move. The top
   * item is a row start in the OLD layout but generally not in the new one —
   * the invariant is that the anchored scroll y places that same item at the
   * viewport top, i.e. the offset sits inside the row found at the anchor.
   */
  function expectAnchorPreserved(beforeCols: number, beforeCell: number, afterCols: number, afterCell: number, scrollTop: number): void {
    const before = computeLayout(seededLibraryBuckets(), beforeCols, beforeCell, GAP, HEADER)
    const { offset } = offsetAtScrollTop(before, scrollTop, PAGE_SIZE)
    const after = computeLayout(seededLibraryBuckets(), afterCols, afterCell, GAP, HEADER)
    const anchored = anchoredScrollTop(before, after, scrollTop)
    expect(anchored).toBe(yAtOffset(after, offset).y)
    const atAnchor = offsetAtScrollTop(after, anchored, PAGE_SIZE).offset
    expect(atAnchor).toBeLessThanOrEqual(offset)
    expect(offset - atAnchor).toBeLessThan(after.cols) // same row in the new layout
  }

  it('keeps the current top item at the viewport top when cols/cell change', () => {
    expectAnchorPreserved(10, 160, 7, 240, 12_345)
  })

  it('keeps the top item anchored when switching back to a denser layout', () => {
    expectAnchorPreserved(7, 240, 10, 160, 98_765)
  })

  it('preserves the anchor at bucket boundaries and mid-timeline positions', () => {
    for (const scrollTop of [0, 1_234, 50_000, 300_000, 640_000]) {
      expectAnchorPreserved(10, 160, 7, 240, scrollTop)
    }
  })

  it('clamps the anchor into a shorter target layout', () => {
    const before = computeLayout(seededLibraryBuckets(), 10, 160, GAP, HEADER)
    const tiny = computeLayout(boundaryBuckets, COLS, CELL, GAP, HEADER)
    const anchored = anchoredScrollTop(before, tiny, before.totalHeight - 1)
    expect(anchored).toBe(yAtOffset(tiny, tiny.totalItems - 1).y)
  })
})

describe('range clamping at the timeline edges', () => {
  const layout = computeLayout(boundaryBuckets, COLS, CELL, GAP, HEADER)

  it('scrollTop 0 maps to the first item, page 0', () => {
    const { offset, page, bucketIndex } = offsetAtScrollTop(layout, 0, PAGE_SIZE)
    expect(offset).toBe(0)
    expect(page).toBe(0)
    expect(bucketIndex).toBe(0)
  })

  it('scrollTop at totalHeight maps into the last row of the last bucket', () => {
    const { offset, bucketIndex } = offsetAtScrollTop(layout, layout.totalHeight, PAGE_SIZE)
    expect(bucketIndex).toBe(3)
    expect(offset).toBe(22) // last row start: prefix[3] + (rows-1) * cols = 12 + 2*5
  })

  it('scrollTop in an empty bucket resolves to the first item of the next non-empty bucket', () => {
    // The 2024-02 band spans top [542, 570).
    const { offset } = offsetAtScrollTop(layout, 555, PAGE_SIZE)
    expect(offset).toBe(12)
  })

  it('negative offsets and offsets past the end clamp to the first/last item', () => {
    expect(yAtOffset(layout, -5).y).toBe(yAtOffset(layout, 0).y)
    expect(yAtOffset(layout, 9999).y).toBe(yAtOffset(layout, 24).y)
    expect(offsetAtScrollTop(layout, -5, PAGE_SIZE).offset).toBe(0)
  })
})

describe('pageRangeForViewport (viewport ±1 screen)', () => {
  it('covers exactly the pages intersecting the ±1-screen band', () => {
    const layout = computeLayout(seededLibraryBuckets(), 10, 160, GAP, HEADER)
    const scrollTop = 50_000
    const viewportHeight = 1000
    const { firstPage, lastPage } = pageRangeForViewport(layout, scrollTop, viewportHeight, 1, PAGE_SIZE)
    const o1 = offsetAtScrollTop(layout, scrollTop - viewportHeight, PAGE_SIZE).offset
    const o2 = offsetAtScrollTop(layout, scrollTop + 2 * viewportHeight, PAGE_SIZE).offset
    expect(firstPage).toBe(Math.floor(o1 / 200))
    expect(lastPage).toBe(Math.floor(o2 / 200))
    // 3 screens ≈ 3000px ≈ 185 items at this density → never more than 4 pages.
    expect(lastPage - firstPage).toBeLessThanOrEqual(4)
  })

  it('is empty for an empty layout or a zero-height viewport', () => {
    const layout = computeLayout(seededLibraryBuckets(), 10, 160, GAP, HEADER)
    expect(pageRangeForViewport(computeLayout([], 10, 160, GAP, HEADER), 0, 1000).lastPage).toBe(-1)
    expect(pageRangeForViewport(layout, 0, 0).lastPage).toBe(-1)
  })

  it('clamps the band at both timeline edges', () => {
    const layout = computeLayout(seededLibraryBuckets(), 10, 160, GAP, HEADER)
    const top = pageRangeForViewport(layout, 0, 1000, 1, PAGE_SIZE)
    expect(top.firstPage).toBe(0)
    const bottom = pageRangeForViewport(layout, layout.totalHeight, 1000, 1, PAGE_SIZE)
    expect(bottom.lastPage).toBe(Math.floor((layout.totalItems - 1) / 200))
  })
})
