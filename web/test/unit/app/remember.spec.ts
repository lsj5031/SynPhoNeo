import { beforeEach, describe, expect, it } from 'vitest'
import { computeLayout } from '../../../src/features/timeline/layout'
import {
  REMEMBER_KEY,
  clearRemembered,
  consumeRestoreOffset,
  firstVisibleOffset,
  loadRemembered,
  offsetToY,
  peekRestoreOffset,
  saveRemembered,
} from '../../../src/app/remember'

/**
 * Remember-state persistence (PRD §3 P1, architecture §5.2, VAL-EX-001..004):
 * view, first-visible offset per view, Filter, density and folder-tree state
 * survive a reload via localStorage. The space toggle is NEVER persisted —
 * the app always starts in 个人 (VAL-EX-011).
 */

const buckets = [
  { year: 2023, month: 5, count: 400 },
  { year: 2023, month: 4, count: 100 },
]
// cols=4, cell=160, gap=2, header=28 → rows [100, 25], step 162.
const layout = computeLayout(buckets, 4, 160)

describe('remember-state persistence', () => {
  beforeEach(() => {
    localStorage.clear()
    clearRemembered()
  })

  it('round-trips the persistable slice', () => {
    saveRemembered({
      view: 'folder',
      density: 120,
      keyword: 'synphoneo',
      cameraIds: [182],
      folderViewId: 202306,
      folderViewName: '06',
      folderExpanded: [2023, 202306],
      folderPath: [2023, 202306],
      offsets: { timeline: 1234, folder: 56 },
    })
    const loaded = loadRemembered()
    expect(loaded?.view).toBe('folder')
    expect(loaded?.density).toBe(120)
    expect(loaded?.keyword).toBe('synphoneo')
    expect(loaded?.cameraIds).toEqual([182])
    expect(loaded?.folderViewId).toBe(202306)
    expect(loaded?.folderExpanded).toEqual([2023, 202306])
    expect(loaded?.offsets).toEqual({ timeline: 1234, folder: 56 })
    // Space is never persisted (VAL-EX-011).
    expect((loaded as unknown as Record<string, unknown>).space).toBeUndefined()
    expect(localStorage.getItem(REMEMBER_KEY)).not.toContain('shared')
  })

  it('rejects corrupt or out-of-range payloads with defaults', () => {
    localStorage.setItem(REMEMBER_KEY, '{not json')
    expect(loadRemembered()).toBeNull()
    localStorage.setItem(REMEMBER_KEY, JSON.stringify({ view: 'nebula', density: 999, cameraIds: 'x' }))
    const loaded = loadRemembered()
    expect(loaded?.view).toBe('timeline')
    expect(loaded?.density).toBe(160)
    expect(loaded?.cameraIds).toEqual([])
  })

  it('restores both media types, defaults old/invalid entries, and persists reset', () => {
    for (const itemType of ['photo', 'video'] as const) {
      saveRemembered({ itemType })
      expect(loadRemembered()?.itemType).toBe(itemType)
    }
    saveRemembered({ itemType: null })
    expect(loadRemembered()?.itemType).toBeNull()
    for (const payload of [{}, { itemType: 'live' }, { itemType: ['video'] }]) {
      localStorage.setItem(REMEMBER_KEY, JSON.stringify(payload))
      expect(loadRemembered()?.itemType).toBeNull()
    }
  })

  it('drops a restored albumIds slice (D31) but keeps the other facet ids', () => {
    // The album dimension is hidden on this DSM build and the gateway hard-
    // 400s a non-empty albumIds — a restored value could never render a chip
    // yet would fail every buckets/items call (web-session-restore).
    localStorage.setItem(
      REMEMBER_KEY,
      JSON.stringify({ albumIds: [9], cameraIds: [182], tagIds: [3] }),
    )
    const loaded = loadRemembered()
    expect(loaded?.albumIds).toEqual([])
    expect(loaded?.cameraIds).toEqual([182])
    expect(loaded?.tagIds).toEqual([3])
  })

  it('offsetToY maps a global offset to its cell top', () => {
    // Section 0: top 0, header 28 → offset 0 at y=28; offset 5 (row 1) at 28+162.
    expect(offsetToY(layout, 0)).toBe(28)
    expect(offsetToY(layout, 5)).toBe(28 + 162)
    // Section 1 starts at prefix 400: top = 28 + 100*162 = 16228.
    expect(offsetToY(layout, 400)).toBe(16228 + 28)
    expect(offsetToY(layout, 403)).toBe(16228 + 28)
  })

  it('offsetToY clamps out-of-range offsets', () => {
    expect(offsetToY(layout, -5)).toBe(28)
    const last = offsetToY(layout, 499)
    expect(offsetToY(layout, 99999)).toBe(last)
  })

  it('firstVisibleOffset inverts scrollTop through the layout', () => {
    expect(firstVisibleOffset(layout, 0, 800)).toBe(0)
    // Scrolled exactly to row 1 of section 0 → offset 4.
    expect(firstVisibleOffset(layout, 28 + 162, 800)).toBe(4)
    // Deep in section 1 (y 16228+28+3*162 → row 3 → 400+12).
    expect(firstVisibleOffset(layout, 16228 + 28 + 3 * 162, 800)).toBe(412)
  })

  it('restore offsets are single-use', () => {
    saveRemembered({ offsets: { timeline: 777, folder: 0 } })
    expect(peekRestoreOffset('timeline')).toBe(777)
    expect(consumeRestoreOffset('timeline')).toBe(777)
    expect(peekRestoreOffset('timeline')).toBeNull()
  })

  it('clear drops the whole entry', () => {
    saveRemembered({ view: 'folder' })
    clearRemembered()
    expect(loadRemembered()).toBeNull()
  })
})
