import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { SparseListEngine } from '../../../../src/features/timeline/engine'
import { GAP, HEADER, computeLayout, PAGE_SIZE } from '../../../../src/features/timeline/layout'
import { TimelineGrid, formatDuration } from '../../../../src/features/timeline/TimelineGrid'
import { metricsForWidth } from '../../../../src/features/timeline/useGridViewport'
import type { Asset, Bucket } from '../../../../src/api/types'
import { appActions, appStore } from '../../../../src/app/store'
import { boundaryBuckets, makeAssets } from './fixtures'

/**
 * Timeline grid component (PRD §5.2/§6.1/§7.5) against a REAL SparseListEngine
 * fed with injected fetch doubles (D15: transport doubles only). jsdom cannot
 * measure layout — the container's client dimensions are stubbed, and the
 * geometry-sensitive rules (gap 2px, sticky, cell size) are CSS-file asserts
 * here plus agent-browser computed-style checks in the feature handoff.
 */

const GRID_CSS = readFileSync('src/features/timeline/timelineGrid.css', 'utf8')

function allReady(assets: Asset[]): Asset[] {
  return assets.map((asset) => ({ ...asset, thumb: { sm: true, m: true, xl: true } }))
}

function stubContainer(width: number, height: number): HTMLDivElement {
  const el = document.createElement('div')
  Object.defineProperty(el, 'clientWidth', { value: width, configurable: true })
  Object.defineProperty(el, 'clientHeight', { value: height, configurable: true })
  document.body.appendChild(el)
  return el
}

function setState(state: Partial<{ density: 120 | 160 | 240; keyword: string; totalCount: number | null; view: 'timeline' | 'folder' }>): void {
  act(() => {
    appStore.setState(() => ({ density: 160, keyword: '', keywordDraft: '', totalCount: null, view: 'timeline', ...state }))
  })
}

interface Harness {
  engine: SparseListEngine
  container: HTMLDivElement
  bucketCalls: number
  itemCalls: { offset: number; limit: number }[]
  resolveBuckets: (buckets: Bucket[]) => void
}

function mountGrid(options: {
  assetsForPage?: (offset: number, limit: number) => Asset[] | Promise<Asset[]>
  density?: 120 | 160 | 240
  width?: number
  height?: number
  onOpenAsset?: (asset: Asset) => void
  /** Fresh buckets per pull (tests that re-resolve with new totals). */
  bucketsFor?: () => Bucket[]
} = {}): Harness {
  const {
    assetsForPage = (offset, limit) => allReady(makeAssets(offset, limit)),
    density = 160,
    width = 1200,
    height = 800,
    onOpenAsset,
  } = options
  // The grid resolves its scroll container as its own parent node — the
  // stubbed container doubles as the testing-library render container.
  const container = stubContainer(width, height)
  const harness: Harness = {
    engine: null as unknown as SparseListEngine,
    container,
    bucketCalls: 0,
    itemCalls: [],
    resolveBuckets: () => {},
  }
  let resolveBuckets: (buckets: Bucket[]) => void = () => {}
  const bucketsPromise = new Promise<Bucket[]>((resolve) => {
    resolveBuckets = resolve
  })
  const engine = new SparseListEngine(
    {
      fetchBuckets: () => {
        harness.bucketCalls += 1
        return options.bucketsFor ? Promise.resolve(options.bucketsFor()) : bucketsPromise
      },
      fetchItems: (offset, limit) => {
        harness.itemCalls.push({ offset, limit })
        return Promise.resolve(assetsForPage(offset, limit))
      },
    },
    { gap: GAP, header: HEADER },
  )
  harness.engine = engine
  harness.resolveBuckets = resolveBuckets
  setState({ density })
  render(<TimelineGrid createEngine={() => engine} onOpenAsset={onOpenAsset} />, { container })
  return harness
}

/** Descending-order fixture small enough for one window (VAL-TL-004). */
const descendingBuckets: Bucket[] = [
  { year: 2024, month: 1, count: 13 },
  { year: 2023, month: 12, count: 7 },
  { year: 2023, month: 11, count: 5 },
  { year: 2023, month: 10, count: 0 },
]

beforeEach(() => {
  setState({})
})

afterEach(() => {
  cleanup()
  document.body.innerHTML = ''
  setState({})
})

describe('TimelineGrid — load order (VAL-TL-001/002)', () => {
  it('overlaps the first page with buckets without attaching cells before layout', async () => {
    const h = mountGrid()
    expect(h.bucketCalls).toBe(1)
    expect(h.itemCalls).toEqual([{ offset: 0, limit: 200 }])
    await act(async () => {
      h.resolveBuckets(boundaryBuckets)
    })
    await waitFor(() => expect(h.itemCalls.length).toBeGreaterThan(0))
    // First page request starts at offset 0 with the 200-item page size.
    expect(h.itemCalls[0]).toEqual({ offset: 0, limit: PAGE_SIZE })
  })

  it('renders placeholder squares + section headers + full scroll height before items land', async () => {
    const h = mountGrid({ assetsForPage: () => new Promise<Asset[]>(() => {}) }) // items never land
    await act(async () => {
      h.resolveBuckets(boundaryBuckets)
    })
    await waitFor(() => expect(document.querySelectorAll('.month-header').length).toBeGreaterThan(0))
    const content = document.querySelector('.timeline-content') as HTMLElement
    const metrics = metricsForWidth(1200, 160)
    const expected = computeLayout(boundaryBuckets, metrics.cols, metrics.cell, GAP, HEADER).totalHeight
    expect(content.style.height).toBe(`${expected}px`)
    // Viewport ±1 screen → placeholders visible, zero images yet (VAL-UI-007).
    expect(document.querySelectorAll('.grid-cell.is-placeholder').length).toBeGreaterThan(0)
    expect(document.querySelectorAll('.grid-cell img').length).toBe(0)
  })

  it('publishes the bucket-sum total to the app store (「约 N 项」)', async () => {
    const h = mountGrid()
    await act(async () => {
      h.resolveBuckets(boundaryBuckets)
    })
    await waitFor(() => expect(appStore.getState().totalCount).toBe(boundaryBuckets.reduce((sum, b) => sum + b.count, 0)))
  })

  it('hides the old total and layout as soon as a new filter starts loading', async () => {
    let pulls = 0
    const container = stubContainer(1200, 800)
    const engine = new SparseListEngine(
      {
        fetchBuckets: () =>
          pulls++ === 0 ? Promise.resolve(boundaryBuckets) : Promise.reject(new Error('gateway unavailable')),
        fetchItems: async () => [],
        shouldAutoRetry: () => false,
      },
      { gap: GAP, header: HEADER },
    )
    render(<TimelineGrid createEngine={() => engine} />, { container })
    await waitFor(() => expect(appStore.getState().totalCount).toBe(boundaryBuckets.reduce((sum, b) => sum + b.count, 0)))

    act(() => appActions.setCondition('ratings', [5]))

    expect(engine.getLayout()).toBeNull()
    expect(appStore.getState().totalCount).toBeNull()
    expect(container.querySelector('.month-section')).toBeNull()
  })
})

describe('TimelineGrid — sections (VAL-TL-003/004/005)', () => {
  it('renders headers in descending bucket order with exact copy and counts', async () => {
    const h = mountGrid()
    await act(async () => {
      h.resolveBuckets(descendingBuckets)
    })
    await waitFor(() => expect(document.querySelectorAll('.month-header').length).toBe(4))
    const headers = Array.from(document.querySelectorAll('.month-header')).map((el) => el.textContent)
    expect(headers).toEqual([
      '2024 年 1 月 · 13 项',
      '2023 年 12 月 · 7 项',
      '2023 年 11 月 · 5 项',
      // Zero-count bucket: header renders, cells do not.
      '2023 年 10 月 · 0 项',
    ])
  })

  it('renders exactly count cells for a section fully inside the window', async () => {
    const h = mountGrid()
    await act(async () => {
      h.resolveBuckets(boundaryBuckets)
    })
    await waitFor(() => expect(document.querySelectorAll('.grid-cell img').length).toBeGreaterThan(0))
    const section = document.querySelector('.month-section[data-year="2023"][data-month="12"]') as HTMLElement
    expect(section).toBeTruthy()
    expect(section.querySelectorAll('.grid-cell').length).toBe(7)
    expect(section.querySelector('.month-header')?.textContent).toBe('2023 年 12 月 · 7 项')
  })

  it('a month with count < cols renders exactly count cells, no fillers (VAL-TL-028)', async () => {
    const h = mountGrid()
    await act(async () => {
      h.resolveBuckets([{ year: 2017, month: 1, count: 3 }])
    })
    await waitFor(() => expect(document.querySelectorAll('.grid-cell').length).toBe(3))
    const cell = metricsForWidth(1200, 160).cell
    const cols = [...document.querySelectorAll('.grid-cell')].map((c) => (c as HTMLElement).style.left)
    expect(cols).toEqual(['0px', `${cell + GAP}px`, `${2 * (cell + GAP)}px`])
  })

  it('keyword pseudo-bucket (0/0 sentinel) renders no month header (API_MAP §5)', async () => {
    const h = mountGrid()
    await act(async () => {
      h.resolveBuckets([{ year: 0, month: 0, count: 40 }])
    })
    await waitFor(() => expect(document.querySelectorAll('.grid-cell').length).toBeGreaterThan(0))
    expect(document.querySelector('.month-header')).toBeNull()
  })
})

describe('TimelineGrid — cell rules (VAL-TL-015/019/017, VAL-UI-018)', () => {
  it('uses the sm tier at density 160 and m at 240; never xl or original', async () => {
    const h = mountGrid({ density: 160 })
    await act(async () => {
      h.resolveBuckets(boundaryBuckets)
    })
    await waitFor(() => expect(document.querySelectorAll('.grid-cell img').length).toBeGreaterThan(0))
    for (const img of Array.from(document.querySelectorAll('.grid-cell img')) as HTMLImageElement[]) {
      expect(img.src).toContain('/api/thumb/')
      expect(new URL(img.src).pathname).toMatch(/\/sm$/)
    }
    // Density → 240: cell > 200 → m tier.
    setState({ density: 240 })
    await waitFor(() => expect(document.querySelectorAll('.grid-cell img[src*="/m?"]').length).toBeGreaterThan(0))
    const allSrcs = Array.from(document.querySelectorAll('.grid-cell img')).map((img) => (img as HTMLImageElement).src)
    expect(allSrcs.length).toBeGreaterThan(0)
    for (const src of allSrcs) {
      expect(new URL(src).pathname).not.toMatch(/\/xl$/)
      expect(src).not.toContain('/api/original')
    }
  })

  it('every img carries alt = filename and decoding = async (VAL-TL-019)', async () => {
    const h = mountGrid()
    await act(async () => {
      h.resolveBuckets(boundaryBuckets)
    })
    await waitFor(() => expect(document.querySelectorAll('.grid-cell img').length).toBeGreaterThan(0))
    const imgs = Array.from(document.querySelectorAll('.grid-cell img')) as HTMLImageElement[]
    for (const img of imgs) {
      expect(img.alt).toMatch(/^IMG_\d+\.jpg$/)
      expect(img.getAttribute('decoding')).toBe('async')
    }
    const idFromSrc = Number(new URL(imgs[0].src).pathname.split('/')[3])
    const expected = makeAssets(0, PAGE_SIZE).find((asset) => asset.id === idFromSrc)
    expect(imgs[0].alt).toBe(expected?.filename)
  })

  it('a failed thumbnail shows the muted broken icon and keeps the cell clickable (VAL-TL-017)', async () => {
    const onOpen = vi.fn()
    const h = mountGrid({ onOpenAsset: onOpen })
    await act(async () => {
      h.resolveBuckets(boundaryBuckets)
    })
    await waitFor(() => expect(document.querySelectorAll('.grid-cell img').length).toBeGreaterThan(0))
    const img = document.querySelector('.grid-cell img') as HTMLImageElement
    const cell = img.closest('.grid-cell') as HTMLElement
    fireEvent.error(img)
    await waitFor(() => expect(document.querySelector('.cell-broken')).toBeTruthy())
    // Still a clickable button wired to the open contract.
    fireEvent.click(cell)
    expect(onOpen).toHaveBeenCalledTimes(1)
  })

  it('a transient thumb failure retries when the asset is refetched (D28 readiness churn)', async () => {
    // DSM flips thumb readiness during its metadata pass: the gateway 404s a
    // not-ready thumb once, then serves it after regeneration (D27/D28). The
    // broken mark must not outlive the exact asset object that failed — a
    // page refetch delivers a NEW asset object and the cell retries once.
    let version = 0
    const bucketsFor = (): Bucket[] => {
      const copy = boundaryBuckets.map((b) => ({ ...b }))
      copy[0] = { ...copy[0]!, count: copy[0]!.count + version } // total changes per version
      return copy
    }
    const h = mountGrid({
      bucketsFor,
      assetsForPage: (offset, limit) =>
        allReady(makeAssets(offset, limit + version)).slice(0, limit),
    })
    await waitFor(() => expect(document.querySelectorAll('.grid-cell img').length).toBeGreaterThan(0))
    const img = document.querySelector('.grid-cell img') as HTMLImageElement
    fireEvent.error(img) // transient 404 while DSM regenerates the thumb
    await waitFor(() => expect(document.querySelector('.cell-broken')).toBeTruthy())

    // The page cache refetches (total change → cache clear) with fresh asset
    // objects; the same URL now succeeds → the cell retries and recovers.
    version = 1
    await act(async () => {
      await h.engine.refreshBuckets()
    })
    await waitFor(() => {
      const recovered = document.querySelector('.grid-cell img')
      expect(recovered).toBeTruthy()
      expect(document.querySelector('.cell-broken')).toBeNull()
    })
    // And a SECOND failure on the new object breaks it again (no auto-heal).
    const img2 = document.querySelector('.grid-cell img') as HTMLImageElement
    fireEvent.error(img2)
    await waitFor(() => expect(document.querySelector('.cell-broken')).toBeTruthy())
  })

  it('a session-expiry broken mark recovers after the re-login epoch bump (VAL-AUTH-013, no broken-image loop)', async () => {
    const h = mountGrid()
    await act(async () => {
      h.resolveBuckets(boundaryBuckets)
    })
    await waitFor(() => expect(document.querySelectorAll('.grid-cell img').length).toBeGreaterThan(0))
    // Thumbs failing with the dead session (401/error) mark their cells broken.
    const img = document.querySelector('.grid-cell img') as HTMLImageElement
    fireEvent.error(img)
    await waitFor(() => expect(document.querySelector('.cell-broken')).toBeTruthy())

    // Re-login success bumps the session epoch: marks clear and the cells
    // re-attempt ONCE (fresh <img> mount — the 401 response was never cached).
    await act(async () => {
      appActions.bumpSessionEpoch()
    })
    await waitFor(() => {
      expect(document.querySelector('.grid-cell img')).toBeTruthy()
      expect(document.querySelector('.cell-broken')).toBeNull()
    })
    // A genuinely broken thumb re-marks immediately after its single retry.
    const img2 = document.querySelector('.grid-cell img') as HTMLImageElement
    fireEvent.error(img2)
    await waitFor(() => expect(document.querySelector('.cell-broken')).toBeTruthy())
  })
})

describe('TimelineGrid — density and scroll mechanics', () => {
  it('recomputes columns per cols = floor(width / (cell + gap)) on density change (VAL-TL-013)', async () => {
    const container = stubContainer(1200, 800)
    const engine = new SparseListEngine(
      {
        fetchBuckets: () => Promise.resolve(boundaryBuckets),
        fetchItems: (offset, limit) => Promise.resolve(allReady(makeAssets(offset, limit))),
      },
      { gap: GAP, header: HEADER },
    )
    const setMetrics = vi.spyOn(engine, 'setMetrics')
    setState({ density: 160 })
    render(<TimelineGrid createEngine={() => engine} />, { container })
    await waitFor(() => expect(document.querySelectorAll('.month-header').length).toBeGreaterThan(0))
    setMetrics.mockClear()
    setState({ density: 240 })
    // 1200 / (240 + 2) → floor(4.96) = 4 columns, and the cells widen to fill
    // the pane exactly (the density value is a target, not a fixed cell size).
    expect(setMetrics).toHaveBeenCalledWith(4, metricsForWidth(1200, 240).cell)
  })

  it('coalesces scroll events into one rAF update and never builds an IntersectionObserver (VAL-TL-024)', async () => {
    const container = stubContainer(1200, 800)
    const engine = new SparseListEngine(
      {
        fetchBuckets: () => Promise.resolve(boundaryBuckets),
        fetchItems: (offset, limit) => Promise.resolve(allReady(makeAssets(offset, limit))),
      },
      { gap: GAP, header: HEADER },
    )
    render(<TimelineGrid createEngine={() => engine} />, { container })
    await waitFor(() => expect(document.querySelectorAll('.month-header').length).toBeGreaterThan(0))

    const observerObserve = vi.fn()
    const rafSpy = vi.spyOn(window, 'requestAnimationFrame')
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        observe = observerObserve
        unobserve = vi.fn()
        disconnect = vi.fn()
      },
    )
    try {
      rafSpy.mockClear()
      for (let i = 0; i < 5; i++) {
        container.scrollTop = 100 + i
        container.dispatchEvent(new Event('scroll'))
      }
      expect(rafSpy).toHaveBeenCalledTimes(1) // rAF batching
      expect(observerObserve).not.toHaveBeenCalled() // no per-cell observers
    } finally {
      vi.unstubAllGlobals()
      rafSpy.mockRestore()
    }
    // Flush the pending rAF inside act so no update lands after the test.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30))
    })
  })
})

describe('TimelineGrid — offscreen cells (VAL-TL-021)', () => {
  it('drops offscreen imgs and re-mounts the same src without refetching the cached page', async () => {
    // 3 × 400 items at 5 columns → tall enough that a 12,000px scroll puts
    // page 0's rows far outside the viewport ±1-screen window.
    const tallBuckets: Bucket[] = [
      { year: 2024, month: 3, count: 400 },
      { year: 2024, month: 2, count: 400 },
      { year: 2024, month: 1, count: 400 },
    ]
    const h = mountGrid()
    await act(async () => {
      h.resolveBuckets(tallBuckets)
    })
    await waitFor(() => expect(document.querySelectorAll('.grid-cell img').length).toBeGreaterThan(0))

    const firstSrc = (document.querySelector('.grid-cell img') as HTMLImageElement).src
    expect(firstSrc).toContain('/api/thumb/')
    const page0Calls = () => h.itemCalls.filter((c) => c.offset === 0).length
    expect(page0Calls()).toBe(1)

    // Deep scroll: the unmount IS the src clear (PRD §6.1 — only viewport
    // ±1 screen renders; unmounting also aborts in-flight thumb downloads).
    await act(async () => {
      h.container.scrollTop = 12_000
      h.container.dispatchEvent(new Event('scroll'))
      await new Promise((resolve) => setTimeout(resolve, 30)) // rAF flush
      await new Promise((resolve) => setTimeout(resolve, 150)) // settle flush
    })
    const srcsDeep = Array.from(document.querySelectorAll('.grid-cell img')).map(
      (img) => (img as HTMLImageElement).src,
    )
    expect(srcsDeep).not.toContain(firstSrc)

    // Re-entry: the same src re-mounts (browser serves it from the immutable
    // HTTP cache) and page 0 is NOT re-fetched — the page cache still has it.
    await act(async () => {
      h.container.scrollTop = 0
      h.container.dispatchEvent(new Event('scroll'))
      await new Promise((resolve) => setTimeout(resolve, 30))
      await new Promise((resolve) => setTimeout(resolve, 150))
    })
    const srcsBack = Array.from(document.querySelectorAll('.grid-cell img')).map(
      (img) => (img as HTMLImageElement).src,
    )
    expect(srcsBack).toContain(firstSrc)
    expect(page0Calls()).toBe(1)
  })
})

describe('TimelineGrid — D28 fresh-upload first-index position', () => {
  it('renders a 1970-01 tail bucket honestly (first-index time = epoch÷1000, displayed as-is)', async () => {
    const h = mountGrid()
    await act(async () => {
      h.resolveBuckets([
        { year: 2026, month: 8, count: 12 },
        { year: 2023, month: 5, count: 9 },
        // D28 (API_MAP §4.1bis): a fresh upload indexes with time = epoch÷1000
        // → a 1970-era bucket at the timeline tail until DSM's metadata pass
        // corrects it hours later. The product displays it as-is.
        { year: 1970, month: 1, count: 1 },
      ])
    })
    await waitFor(() => expect(document.querySelectorAll('.month-header').length).toBe(3))
    const headers = Array.from(document.querySelectorAll('.month-header')).map((el) => el.textContent)
    expect(headers[0]).toBe('2026 年 8 月 · 12 项')
    expect(headers[headers.length - 1]).toBe('1970 年 1 月 · 1 项')
    const tail = document.querySelector('.month-section[data-year="1970"][data-month="1"]') as HTMLElement | null
    expect(tail).toBeTruthy()
    expect(tail?.querySelectorAll('.grid-cell').length).toBe(1)
  })
})

describe('TimelineGrid — empty result state (VAL-FLT-025)', () => {
  it('zero buckets render the centered empty copy; 清空筛选 resets the filter', async () => {
    // A condition is active (the empty state belongs to a filtered result).
    act(() => {
      appStore.setState(() => ({ cameraIds: [182] }))
    })
    const h = mountGrid({ bucketsFor: () => [] })
    await act(async () => {
      h.resolveBuckets([])
    })
    await waitFor(() => expect(screen.getByText('没有符合条件的照片')).toBeTruthy())
    expect(screen.getByRole('button', { name: '清空筛选' })).toBeTruthy()
    expect(screen.getByRole('status')).toBeTruthy()

    // Clicking the link clears every condition (full library restored).
    fireEvent.click(screen.getByRole('button', { name: '清空筛选' }))
    expect(appStore.getState().cameraIds).toEqual([])
  })
})

describe('TimelineGrid — video/live cell badges (VAL-TL-018, VAL-LB-016 video legs)', () => {
  function mixedAssets(offset: number, count: number): Asset[] {
    return makeAssets(offset, count).map((asset, i) =>
      i % 5 === 0
        ? { ...asset, filename: `VID_${asset.id}.mp4`, type: 'video' as const, duration: 10 }
        : asset,
    )
  }

  it('video cells show the play icon + 0:10 duration badge; photo cells show neither', async () => {
    const h = mountGrid({ assetsForPage: (offset, limit) => allReady(mixedAssets(offset, limit)) })
    await act(async () => {
      h.resolveBuckets(boundaryBuckets)
    })
    await waitFor(() => expect(document.querySelectorAll('.grid-cell img').length).toBeGreaterThan(0))
    const videos = document.querySelectorAll('.grid-cell[data-asset-type="video"]')
    expect(videos.length).toBeGreaterThan(0)
    for (const cell of videos) {
      const badge = cell.querySelector('.cell-video-badge')
      expect(badge).toBeTruthy()
      expect(badge?.textContent).toContain('▶')
      expect(badge?.textContent).toContain('0:10')
    }
    const photos = document.querySelectorAll('.grid-cell[data-asset-type="photo"]')
    expect(photos.length).toBeGreaterThan(0)
    for (const cell of photos) {
      expect(cell.querySelector('.cell-video-badge')).toBeNull()
      expect(cell.querySelector('.cell-live-dot')).toBeNull()
    }
  })

  it('duration formats m:ss under an hour and h:mm:ss above it', async () => {
    expect(formatDuration(10)).toBe('0:10')
    expect(formatDuration(62)).toBe('1:02')
    expect(formatDuration(3723)).toBe('1:02:03')
    expect(formatDuration(0)).toBe('0:00')
  })

  it('a video without a duration still shows the play icon (no badge text)', async () => {
    const h = mountGrid({
      assetsForPage: (offset, limit) =>
        allReady(makeAssets(offset, limit).map((a) => ({ ...a, type: 'video' as const }))),
    })
    await act(async () => {
      h.resolveBuckets(boundaryBuckets)
    })
    await waitFor(() => expect(document.querySelectorAll('.grid-cell img').length).toBeGreaterThan(0))
    for (const badge of document.querySelectorAll('.cell-video-badge')) {
      expect(badge.textContent).toContain('▶')
      expect(badge.textContent?.trim()).toBe('▶')
    }
  })

  it('live cells show the corner dot (type-conditional; D29: no live rows on this build, unit-level only)', async () => {
    const h = mountGrid({
      assetsForPage: (offset, limit) =>
        allReady(makeAssets(offset, limit).map((a, i) => (i === 1 ? { ...a, type: 'live' as const } : a))),
    })
    await act(async () => {
      h.resolveBuckets(boundaryBuckets)
    })
    await waitFor(() => expect(document.querySelectorAll('.grid-cell img').length).toBeGreaterThan(0))
    const live = document.querySelector('.grid-cell[data-asset-type="live"]')
    expect(live?.querySelector('.cell-live-dot')).toBeTruthy()
    expect(live?.querySelector('.cell-video-badge')).toBeNull()
  })
})

describe('TimelineGrid — grid CSS rules (geometry verified live via agent-browser)', () => {
  // Strip /* */ comments so the forbidden-pattern sweep only sees real rules.
  const cssRules = GRID_CSS.replace(/\/\*[\s\S]*?\*\//g, '')

  it('stylesheet: sticky 28px header, token placeholder, cover fit, no per-cell motion', () => {
    expect(cssRules).toMatch(/\.month-header\s*{[^}]*position: sticky/)
    expect(cssRules).toMatch(/\.month-header\s*{[^}]*height: 28px/)
    expect(cssRules).toMatch(/\.grid-cell\s*{[^}]*background: var\(--placeholder\)/)
    expect(cssRules).toMatch(/\.grid-cell img\s*{[^}]*object-fit: cover/)
    // Chrome may animate; cells may not move or scale. The single hover
    // affordance is a 1px ring (opacity only) and a brightness filter.
    expect(cssRules).not.toMatch(/animation|@keyframes/)
    expect(cssRules).not.toMatch(/\.grid-cell[^{]*\{[^}]*transform/)
    expect(cssRules).not.toMatch(/\.grid-cell:hover[^{]*\{[^}]*scale/)
    // No per-cell margins — the 2px gap comes from layout math (--gap token).
    expect(cssRules).not.toMatch(/margin/)
  })
})

describe('recent results follow synchronous session invalidation', () => {
  it.each(['epoch', 'account', 'expired', 'logout'] as const)('invalidates before a batched filter change on %s', async change => {
    act(() => appStore.setState(() => ({ authenticated: true, reloginOpen: false, accountName: 'fixture' })))
    const h = mountGrid({ bucketsFor: () => [{ year: 2026, month: 1, count: 1000 }] })
    await waitFor(() => expect(h.engine.getPage(0)).toBeDefined())
    act(() => { appActions.setKeywordDraft('holiday'); appActions.commitKeyword() })
    await waitFor(() => expect(h.bucketCalls).toBe(2))
    await waitFor(() => expect(h.engine.getPage(0)).toBeDefined())
    act(() => appActions.clearKeyword())
    expect(h.bucketCalls).toBe(2) // fresh original query restored, no network
    act(() => { appActions.setKeywordDraft('holiday'); appActions.commitKeyword() })
    expect(h.bucketCalls).toBe(2)
    act(() => {
      if (change === 'epoch') appActions.bumpSessionEpoch()
      if (change === 'account') appActions.setAccountName('other')
      if (change === 'expired') appActions.openRelogin()
      if (change === 'logout') appActions.setAuthenticated(false)
      appActions.clearKeyword()
    })
    await waitFor(() => expect(h.bucketCalls).toBe(3))
    cleanup()
    act(() => appStore.setState(() => ({ authenticated: false, reloginOpen: false, accountName: null })))
  })
})
