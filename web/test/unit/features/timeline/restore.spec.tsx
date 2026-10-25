import { act, cleanup } from '@testing-library/react'
import { render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SparseListEngine } from '../../../../src/features/timeline/engine'
import { GAP, HEADER, computeLayout } from '../../../../src/features/timeline/layout'
import { metricsForWidth } from '../../../../src/features/timeline/useGridViewport'
import { offsetToY } from '../../../../src/app/remember'
import type { Asset, Bucket } from '../../../../src/api/types'
import { makeAssets } from './fixtures'
import { REMEMBER_KEY } from '../../../../src/app/remember'

/**
 * Position restore (VAL-EX-001/002): a remembered first-visible offset
 * re-anchors the grid's scroll once buckets land (two-phase — the spacer
 * height commits before scrollTop is assigned). Fresh module imports per
 * test: restore offsets are single-use module state.
 */

const buckets: Bucket[] = [
  { year: 2023, month: 5, count: 400 },
  { year: 2023, month: 4, count: 100 },
]
// cols @1200px/160 target: floor(1200/162) = 7; the grid fits cells to the
// pane, so the layout uses the effective (fitted) cell, not the 160 target.
const METRICS = metricsForWidth(1200, 160)
const EXPECTED_Y = offsetToY(computeLayout(buckets, METRICS.cols, METRICS.cell), 404)

function stubContainer(width: number, height: number): HTMLDivElement {
  const el = document.createElement('div')
  Object.defineProperty(el, 'clientWidth', { value: width, configurable: true })
  Object.defineProperty(el, 'clientHeight', { value: height, configurable: true })
  document.body.appendChild(el)
  return el
}

function readyAssets(offset: number, limit: number): Asset[] {
  return makeAssets(offset, limit).map((asset) => ({ ...asset, thumb: { sm: true, m: true, xl: true } }))
}

describe('timeline position restore (VAL-EX-001)', () => {
  beforeEach(() => {
    vi.resetModules()
    localStorage.clear()
  })

  afterEach(() => {
    cleanup()
    document.body.innerHTML = ''
    vi.resetModules()
    localStorage.clear()
  })

  it('re-anchors scroll to the remembered offset after buckets land', async () => {
    localStorage.setItem(
      REMEMBER_KEY,
      JSON.stringify({ view: 'timeline', density: 160, offsets: { timeline: 404, folder: 0 } }),
    )
    const { TimelineGrid } = await import('../../../../src/features/timeline/TimelineGrid')
    let resolveBuckets: (buckets: Bucket[]) => void = () => {}
    const engine = new SparseListEngine(
      {
        fetchBuckets: () => new Promise<Bucket[]>((resolve) => {
          resolveBuckets = resolve
        }),
        fetchItems: (offset, limit) => Promise.resolve(readyAssets(offset, limit)),
      },
      { gap: GAP, header: HEADER },
    )
    const container = stubContainer(1200, 800)
    render(<TimelineGrid createEngine={() => engine} />, { container })
    expect(container.scrollTop).toBe(0)
    await act(async () => {
      resolveBuckets(buckets)
    })
    expect(container.scrollTop).toBe(EXPECTED_Y)
  })

  it('stays at top when nothing was remembered', async () => {
    const { TimelineGrid } = await import('../../../../src/features/timeline/TimelineGrid')
    let resolveBuckets: (buckets: Bucket[]) => void = () => {}
    const engine = new SparseListEngine(
      {
        fetchBuckets: () => new Promise<Bucket[]>((resolve) => {
          resolveBuckets = resolve
        }),
        fetchItems: (offset, limit) => Promise.resolve(readyAssets(offset, limit)),
      },
      { gap: GAP, header: HEADER },
    )
    const container = stubContainer(1200, 800)
    render(<TimelineGrid createEngine={() => engine} />, { container })
    await act(async () => {
      resolveBuckets(buckets)
    })
    expect(container.scrollTop).toBe(0)
  })
})
