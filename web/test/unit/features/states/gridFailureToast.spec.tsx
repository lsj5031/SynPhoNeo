import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TimelineGrid } from '../../../../src/features/timeline/TimelineGrid'
import { ToastHost } from '../../../../src/ui/Toast'
import { ApiError } from '../../../../src/api/client'
import { appStore } from '../../../../src/app/store'
import { dismissToast } from '../../../../src/ui/Toast'
import type { Asset, Filter, Page } from '../../../../src/api/types'
import { makeAssets, seededLibraryBuckets } from '../timeline/fixtures'

/**
 * The grid's DEFAULT engine wiring (defaultCreateEngine) against a mocked
 * gateway client — the production PRD §7.7 failure surface:
 * - request failure (network/5xx): ONE automatic retry, then the top-center
 *   toast 「加载失败 · 重试」 with loaded content retained (VAL-UI-008);
 * - gateway 503 (NAS busy): placeholders retained, NO toast, the next scroll
 *   settle re-requests the missing pages (VAL-UI-009).
 * D15: transport doubles at the fetch boundary only.
 */

vi.mock('../../../../src/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../src/api/client')>()
  return {
    ...actual,
    getBuckets: vi.fn(),
    getItems: vi.fn(),
  }
})

const clientMock = await import('../../../../src/api/client')
const getBucketsMock = vi.mocked(clientMock.getBuckets)
const getItemsMock = vi.mocked(clientMock.getItems)

function allReady(assets: Asset[]): Asset[] {
  return assets.map((asset) => ({ ...asset, thumb: { sm: true, m: true, xl: true } }))
}

function okPage(_filter: Filter, offset: number): Promise<Page> {
  return Promise.resolve({ offset, items: allReady(makeAssets(offset, 200)) })
}

function stubContainer(width: number, height: number): HTMLDivElement {
  const el = document.createElement('div')
  Object.defineProperty(el, 'clientWidth', { value: width, configurable: true })
  Object.defineProperty(el, 'clientHeight', { value: height, configurable: true })
  document.body.appendChild(el)
  return el
}

/** jsdom has no layout: flush the scroll → rAF → 100ms settle chain by time. */
async function scrollAndSettle(container: HTMLDivElement, scrollTop: number): Promise<void> {
  await act(async () => {
    container.scrollTop = scrollTop
    container.dispatchEvent(new Event('scroll'))
    await new Promise((resolve) => setTimeout(resolve, 30)) // rAF flush
    await new Promise((resolve) => setTimeout(resolve, 150)) // settle flush
  })
}

function setState(state: Partial<{ density: 120 | 160 | 240; keyword: string; keywordDraft: string; totalCount: number | null; view: 'timeline' | 'folder' }>): void {
  act(() => {
    appStore.setState(() => ({ density: 160, keyword: '', keywordDraft: '', totalCount: null, view: 'timeline', ...state }))
  })
}

/** Deep enough that the band lands on page 1 while page-0 cells (with their
 * thumbnails) stay rendered at the window's top edge — cols = 7 at 1200px. */
const PAGE1_SCROLL = 5_300

async function mountGrid(): Promise<HTMLDivElement> {
  getBucketsMock.mockResolvedValue(seededLibraryBuckets())
  const container = stubContainer(1200, 800)
  setState({})
  // The failure toast is shell-level (App mounts ToastHost) — mount it here
  // so the grid's default wiring is observable end to end.
  render(
    <>
      <TimelineGrid />
      <ToastHost />
    </>,
    { container },
  )
  await waitFor(() => expect(document.querySelectorAll('.month-header').length).toBeGreaterThan(0))
  return container
}

function resetState(): void {
  cleanup()
  document.body.innerHTML = ''
  setState({})
  dismissToast()
  vi.clearAllMocks()
}

describe('grid failure wiring (VAL-UI-008: retry once, then toast)', () => {
  afterEach(resetState)

  it('a failed page request auto-retries once, then toasts with loaded cells retained', async () => {
    // Mocks go up FIRST: the mount-time settle fetches page 0 immediately
    // after the buckets apply.
    getItemsMock
      .mockImplementationOnce(okPage) // first screen loads
      .mockRejectedValueOnce(new ApiError(502, '连不上 NAS')) // page 1 (scroll target)
      .mockRejectedValueOnce(new ApiError(502, '连不上 NAS')) // its ONE automatic retry
      .mockImplementation(okPage)
    const container = await mountGrid()

    await scrollAndSettle(container, 0)
    await waitFor(() => expect(document.querySelectorAll('.grid-cell img').length).toBeGreaterThan(0))
    const heightBefore = (document.querySelector('.timeline-content') as HTMLElement).style.height

    // Scroll into an unfetched page: it 502s, the engine auto-retries once,
    // then the failure toast appears — over the INTACT, still-loaded grid.
    await scrollAndSettle(container, PAGE1_SCROLL)
    await waitFor(
      () => expect(document.querySelector('.toast')?.textContent).toBe('加载失败 · 重试'),
      { timeout: 3_000 }, // one automatic retry (~1s) precedes the toast
    )
    expect(document.querySelectorAll('.toast')).toHaveLength(1) // VAL-UI-024
    expect(document.querySelectorAll('.grid-cell img').length).toBeGreaterThan(0) // loaded content retained
    expect((document.querySelector('.timeline-content') as HTMLElement).style.height).toBe(heightBefore)

    // 重试 re-issues the request; recovery fills the page-1 band cells.
    fireEvent.click(document.querySelector('.toast-action') as HTMLButtonElement)
    await waitFor(() => expect(document.querySelectorAll('.grid-cell img').length).toBeGreaterThan(20))
    await waitFor(() => expect(document.querySelector('.toast')).toBeNull())
    expect(getItemsMock.mock.calls.length).toBeGreaterThanOrEqual(4) // page0 + fail + auto-retry + manual retry
  })

  it('the toast re-shows (never stacks) when the manual retry fails again', async () => {
    getItemsMock
      .mockImplementationOnce(okPage)
      .mockRejectedValue(new ApiError(502, '连不上 NAS'))
    const container = await mountGrid()

    await scrollAndSettle(container, 0)
    await waitFor(() => expect(document.querySelectorAll('.grid-cell img').length).toBeGreaterThan(0))
    await scrollAndSettle(container, PAGE1_SCROLL)
    await waitFor(() => expect(document.querySelector('.toast-action')).toBeTruthy(), { timeout: 3_000 })

    fireEvent.click(document.querySelector('.toast-action') as HTMLButtonElement)
    await waitFor(() => expect(document.querySelector('.toast')?.textContent).toBe('加载失败 · 重试'), { timeout: 3_000 })
    expect(document.querySelectorAll('.toast')).toHaveLength(1) // replaced, not stacked
  })
})

describe('grid failure wiring (VAL-UI-009: gateway 503 stays silent)', () => {
  afterEach(resetState)

  it('503 keeps placeholders, never toasts, and the next settle fills the pages', async () => {
    getItemsMock
      .mockImplementationOnce(okPage)
      .mockRejectedValueOnce(new ApiError(503, '当前请求过多，请稍后重试'))
      .mockImplementation(okPage)
    const container = await mountGrid()

    await scrollAndSettle(container, 0)
    await waitFor(() => expect(document.querySelectorAll('.grid-cell img').length).toBeGreaterThan(0))

    // The scroll-target page 503s: placeholders stay, NO toast appears (the
    // engine's automatic retry is bypassed for 503 — silent lane).
    await scrollAndSettle(container, PAGE1_SCROLL)
    await new Promise((resolve) => setTimeout(resolve, 1_300)) // past any retry window
    expect(document.querySelector('.toast')).toBeNull()
    expect(document.querySelectorAll('.grid-cell.is-placeholder').length).toBeGreaterThan(0)

    // After the busy window passes, the next scroll settle re-fetches and fills.
    await scrollAndSettle(container, PAGE1_SCROLL + 100)
    await waitFor(() => expect(document.querySelectorAll('.grid-cell img').length).toBeGreaterThan(20))
    expect(document.querySelector('.toast')).toBeNull()
  })
})
