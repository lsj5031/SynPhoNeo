import { PAGE_SIZE, bucketIndexAtScrollTop, type Layout } from './layout'

/**
 * Viewport windowing (PRD §6.1): which sections and cells intersect the
 * viewport ± `prefetchScreens` screens. Pure function so the bounded-DOM rule
 * (≤ 3 screens) is unit-testable without a browser. Zero-count buckets own no
 * offsets but can still intersect via their header band — they render as a
 * bare sticky header.
 */

export interface WindowCell {
  /** Global item offset (the engine's page-cache key space). */
  offset: number
  /** Row within the section (0-based). */
  row: number
  /** Column within the row (0-based). */
  col: number
  /** Page index: floor(offset / pageSize) — one in-flight request per page. */
  page: number
}

export interface WindowSection {
  bucketIndex: number
  cells: WindowCell[]
}

export function visibleWindow(
  layout: Layout,
  scrollTop: number,
  viewportHeight: number,
  prefetchScreens = 1,
  pageSize: number = PAGE_SIZE,
): WindowSection[] {
  if (layout.top.length === 0 || layout.totalHeight === 0 || viewportHeight <= 0) return []

  const viewTop = Math.max(0, scrollTop - prefetchScreens * viewportHeight)
  const viewBottom = Math.min(layout.totalHeight - 1, scrollTop + (prefetchScreens + 1) * viewportHeight)
  const first = bucketIndexAtScrollTop(layout, viewTop)
  if (first < 0) return []

  const sections: WindowSection[] = []
  for (let k = first; k < layout.buckets.length && layout.top[k] <= viewBottom; k++) {
    const count = layout.buckets[k].count
    const contentTop = layout.top[k] + layout.header
    // A window ending inside the header band renders the header only.
    const firstRow = Math.max(0, Math.floor((viewTop - contentTop) / (layout.cell + layout.gap)))
    const lastRow = Math.min(layout.rows[k] - 1, Math.floor((viewBottom - contentTop) / (layout.cell + layout.gap)))
    const cells: WindowCell[] = []
    if (count > 0 && lastRow >= firstRow) {
      for (let row = firstRow; row <= lastRow; row++) {
        for (let col = 0; col < layout.cols; col++) {
          const inRow = row * layout.cols + col
          if (inRow >= count) break // partial last row / count < cols: no filler cells
          const offset = layout.prefix[k] + inRow
          cells.push({ offset, row, col, page: Math.floor(offset / pageSize) })
        }
      }
    }
    sections.push({ bucketIndex: k, cells })
  }
  return sections
}
