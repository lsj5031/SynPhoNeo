import { describe, expect, it } from 'vitest'
import { computeLayout, GAP, HEADER } from '../../../../src/features/timeline/layout'
import { visibleWindow } from '../../../../src/features/timeline/visibleWindow'
import { boundaryBuckets, seededLibraryBuckets } from './fixtures'

const CELL = 160
const COLS = 5

describe('visibleWindow (PRD §6.1 viewport ±1 screen)', () => {
  it('returns an empty window before the viewport is measured', () => {
    const layout = computeLayout(boundaryBuckets, COLS, CELL)
    expect(visibleWindow(layout, 0, 0)).toEqual([])
    expect(visibleWindow(computeLayout([], COLS, CELL), 0, 800)).toEqual([])
  })

  it('at the top the window covers the ±1-screen band, clamped to the layout', () => {
    const layout = computeLayout(boundaryBuckets, COLS, CELL)
    const vh = 800
    const sections = visibleWindow(layout, 0, vh, 1)
    // Layout total = 922px < the 3-screen band → every section intersects.
    expect(sections.map((s) => s.bucketIndex)).toEqual([0, 1, 2, 3])
    // 7 items at 5 cols → row 0 full, row 1 partial: exactly 7 cells, no fillers.
    expect(sections[0].cells).toHaveLength(7)
    expect(sections[0].cells.map((c) => c.offset)).toEqual([0, 1, 2, 3, 4, 5, 6])
    expect(sections[0].cells[5]).toMatchObject({ row: 1, col: 0 })
    // The zero-count section renders header-only.
    expect(sections[2].cells).toEqual([])
  })

  it('renders a zero-count bucket intersecting the window as a bare header (no cells)', () => {
    const layout = computeLayout(boundaryBuckets, COLS, CELL)
    const vh = 800
    const sections = visibleWindow(layout, 700, vh, 1)
    // Window [700-800, 700+1600) spans the empty 2024-02 bucket.
    expect(sections.map((s) => s.bucketIndex)).toContain(2)
    const empty = sections.find((s) => s.bucketIndex === 2)
    expect(empty?.cells).toEqual([])
  })

  it('clips deep windows to the visible row band of a tall section', () => {
    const layout = computeLayout([{ year: 2018, month: 1, count: 3000 }], COLS, CELL)
    const vh = 800
    // scrollTop deep into the section: row 100 area.
    const scrollTop = HEADER + 100 * (CELL + GAP)
    const sections = visibleWindow(layout, scrollTop, vh, 1)
    expect(sections).toHaveLength(1)
    const cells = sections[0].cells
    const rows = new Set(cells.map((c) => c.row))
    // ±1 screen ≈ 5 rows per screen at 160px + 800vh → ≤ 15 distinct rows.
    expect(rows.size).toBeLessThanOrEqual(15)
    for (const row of rows) {
      // The row containing the band edge may start slightly above it.
      expect(row * (CELL + GAP) + HEADER + CELL + GAP).toBeGreaterThan(scrollTop - vh)
      expect(row * (CELL + GAP)).toBeLessThan(scrollTop + 2 * vh)
    }
    // DOM bound ≤ 3 screens of cells (§6.1).
    expect(cells.length).toBeLessThanOrEqual(COLS * Math.ceil((3 * vh) / (CELL + GAP)) + COLS)
  })

  it('a month with count < cols renders exactly count cells (VAL-TL-028 shape)', () => {
    const layout = computeLayout([{ year: 2017, month: 1, count: 3 }], COLS, CELL)
    const sections = visibleWindow(layout, 0, 800, 1)
    expect(sections[0].cells).toHaveLength(3)
    expect(sections[0].cells.map((c) => c.col)).toEqual([0, 1, 2])
  })

  it('window bottoms clamp at the last item of the last bucket (VAL-TL-027 shape)', () => {
    const layout = computeLayout(seededLibraryBuckets(), COLS, CELL)
    const maxScroll = layout.totalHeight - 800
    const sections = visibleWindow(layout, maxScroll, 800, 1)
    const last = sections[sections.length - 1]
    const lastBucket = layout.buckets.length - 1
    expect(last.bucketIndex).toBe(lastBucket)
    const maxOffset = layout.totalItems - 1
    expect(last.cells.some((c) => c.offset === maxOffset)).toBe(true)
    // No cell beyond the final item.
    for (const section of sections) for (const cell of section.cells) expect(cell.offset).toBeLessThan(layout.totalItems)
  })

  it('cell page keys follow the global offset', () => {
    const layout = computeLayout(seededLibraryBuckets(), COLS, CELL)
    const sections = visibleWindow(layout, 0, 800, 1)
    for (const section of sections) {
      for (const cell of section.cells) {
        expect(cell.page).toBe(Math.floor(cell.offset / 200))
      }
    }
  })
})
