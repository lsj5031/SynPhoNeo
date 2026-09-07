import type { Bucket } from '../../api/types'

/**
 * Sparse virtual list layout math — PRD §6.2 verbatim (pure functions, no React).
 *
 * One month section per bucket: a 28px sticky header plus ceil(count / cols)
 * rows of (cell + gap). Total height is known the instant buckets arrive, so
 * the scrollbar works before any item metadata is fetched.
 *
 * Page size is a network constant (§6.3) used by the scrollTop→page step of
 * the §6.2 algorithm; it is a parameter so tests can exercise page math.
 */

/** Page size in items — PRD §6.3. */
export const PAGE_SIZE = 200

/** Section gap in px — PRD §6.2. */
export const GAP = 2

/** Month section header height in px — PRD §6.2. */
export const HEADER = 28

export interface Layout {
  buckets: Bucket[]
  /** Grid metrics the layout was computed with (PRD §6.1 density). */
  cols: number
  cell: number
  gap: number
  header: number
  /** rows[k] = ceil(count[k] / cols) */
  rows: number[]
  /** height[k] = header + rows[k] * (cell + gap) */
  height: number[]
  /** top[k] = pixel offset of section k (k === 0 → 0). */
  top: number[]
  /** prefix[k] = global item offset of section k's first item. */
  prefix: number[]
  /** top[last] + height[last]. */
  totalHeight: number
  /** Σ count[k]. */
  totalItems: number
}

export function computeLayout(buckets: Bucket[], cols: number, cell: number, gap: number = GAP, header: number = HEADER): Layout {
  const n = buckets.length
  const rows: number[] = new Array(n)
  const height: number[] = new Array(n)
  const top: number[] = new Array(n)
  const prefix: number[] = new Array(n)
  let totalItems = 0
  for (let k = 0; k < n; k++) {
    const count = buckets[k].count
    rows[k] = Math.ceil(count / cols)
    height[k] = header + rows[k] * (cell + gap)
    top[k] = k === 0 ? 0 : top[k - 1] + height[k - 1]
    prefix[k] = k === 0 ? 0 : prefix[k - 1] + buckets[k - 1].count
    totalItems += count
  }
  const totalHeight = n === 0 ? 0 : top[n - 1] + height[n - 1]
  return { buckets, cols, cell, gap, header, rows, height, top, prefix, totalHeight, totalItems }
}

/**
 * Binary search for the section containing a scrollTop: top[k] ≤ scrollTop <
 * top[k] + height[k]. Heights are always positive (the header alone is 28px),
 * so `top` is strictly increasing and the predicate is monotone.
 */
export function bucketIndexAtScrollTop(layout: Layout, scrollTop: number): number {
  const n = layout.top.length
  if (n === 0) return -1
  const s = Math.min(Math.max(scrollTop, 0), layout.totalHeight - 1)
  let lo = 0
  let hi = n - 1
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (s < layout.top[mid] + layout.height[mid]) hi = mid
    else lo = mid + 1
  }
  return lo
}

/**
 * scrollTop → global item offset (PRD §6.2):
 *   r = max(0, floor((scrollTop - top[k] - header) / (cell + gap)))
 *   offset = prefix[k] + r * cols
 *   page = floor(offset / pageSize)
 * A scrollTop inside an empty bucket's header band resolves to the first
 * offset of the next non-empty bucket (prefix is shared).
 */
export function offsetAtScrollTop(
  layout: Layout,
  scrollTop: number,
  pageSize: number = PAGE_SIZE,
): { bucketIndex: number; offset: number; page: number } {
  const k = bucketIndexAtScrollTop(layout, scrollTop)
  if (k < 0) return { bucketIndex: -1, offset: 0, page: 0 }
  const s = Math.min(Math.max(scrollTop, 0), layout.totalHeight - 1)
  const r = Math.max(0, Math.floor((s - layout.top[k] - layout.header) / (layout.cell + layout.gap)))
  const offset = layout.prefix[k] + r * layout.cols
  return { bucketIndex: k, offset, page: Math.floor(offset / pageSize) }
}

/**
 * Global offset → pixel y of the item's row top (PRD §6.2):
 *   y = top[k] + header + floor((offset - prefix[k]) / cols) * (cell + gap)
 * Zero-count buckets own an empty prefix interval, so the binary search
 * naturally skips them.
 */
export function yAtOffset(layout: Layout, offset: number): { y: number; bucketIndex: number } {
  const n = layout.prefix.length
  if (n === 0 || layout.totalItems === 0) return { y: 0, bucketIndex: -1 }
  const o = Math.min(Math.max(offset, 0), layout.totalItems - 1)
  let lo = 0
  let hi = n - 1
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (o < layout.prefix[mid] + layout.buckets[mid].count) hi = mid
    else lo = mid + 1
  }
  const row = Math.floor((o - layout.prefix[lo]) / layout.cols)
  return { y: layout.top[lo] + layout.header + row * (layout.cell + layout.gap), bucketIndex: lo }
}

/**
 * Anchor preservation (PRD §6.2 last line): after a density or width change,
 * keep the current top item's global offset stationary on screen.
 */
export function anchoredScrollTop(prev: Layout, next: Layout, prevScrollTop: number): number {
  const { offset } = offsetAtScrollTop(prev, prevScrollTop)
  return yAtOffset(next, offset).y
}

/**
 * Pages covering the viewport ±`screens` screens (PRD §6.1/§6.3: render and
 * prefetch at most 3 screens of content). Returns an inclusive page range;
 * `lastPage < firstPage` means nothing to fetch.
 */
export function pageRangeForViewport(
  layout: Layout,
  scrollTop: number,
  viewportHeight: number,
  screens = 1,
  pageSize: number = PAGE_SIZE,
): { firstPage: number; lastPage: number } {
  if (layout.top.length === 0 || layout.totalHeight === 0 || viewportHeight <= 0) {
    return { firstPage: 0, lastPage: -1 }
  }
  const yStart = Math.max(0, scrollTop - screens * viewportHeight)
  const yEnd = Math.min(layout.totalHeight - 1, scrollTop + (screens + 1) * viewportHeight)
  const first = offsetAtScrollTop(layout, yStart, pageSize).offset
  const last = offsetAtScrollTop(layout, yEnd, pageSize).offset
  return { firstPage: Math.floor(first / pageSize), lastPage: Math.floor(last / pageSize) }
}
