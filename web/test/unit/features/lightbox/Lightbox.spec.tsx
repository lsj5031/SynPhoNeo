import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import React, { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { SparseListEngine } from '../../../../src/features/timeline/engine'
import { GAP, HEADER, PAGE_SIZE } from '../../../../src/features/timeline/layout'
import { Lightbox } from '../../../../src/features/lightbox/Lightbox'
import { clearExifCache } from '../../../../src/features/lightbox/exifCache'
import { appStore } from '../../../../src/app/store'
import { useGlobalKeys } from '../../../../src/app/useGlobalKeys'
import type { Asset, Bucket, Filter } from '../../../../src/api/types'
import { makeAssets } from '../timeline/fixtures'

/**
 * Lightbox overlay (PRD §5.6/§7.6) against a REAL SparseListEngine fed with
 * injected fetch doubles (D15: transport doubles only). The engine's default
 * page size is 200 — a one-month 400-item bucket yields two pages, which makes
 * the page-edge fetch (VAL-LB-007) directly observable at offset 199 → 200.
 */

const LIGHTBOX_CSS = readFileSync('src/features/lightbox/lightbox.css', 'utf8')

/** getExif double at the transport boundary (the lightbox has no fetch hooks). */
const { exifMock } = vi.hoisted(() => ({ exifMock: vi.fn<(id: number) => Promise<Record<string, string>>>() }))

vi.mock('../../../../src/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../src/api/client')>()
  return { ...actual, getExif: (id: number) => exifMock(id) }
})

function allReady(assets: Asset[]): Asset[] {
  return assets.map((asset) => ({ ...asset, thumb: { sm: true, m: true, xl: true } }))
}

const fullFilter: Filter = {
  space: 'personal',
  albumIds: [],
  personIds: [],
  cameraIds: [],
  lensIds: [],
  tagIds: [],
  ratings: [],
}

/** One month, 400 items → exactly 2 pages of PAGE_SIZE. */
const buckets: Bucket[] = [{ year: 2024, month: 1, count: 400 }]

class FakeImage {
  src = ''
  fetchPriority = 'auto'
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  decode = vi.fn(() => Promise.resolve())
}

/** Stubs the global Image so xl preloads are observable (jsdom never loads). */
function stubImage(): FakeImage[] {
  const created: FakeImage[] = []
  const Ctor = class extends FakeImage {
    constructor() {
      super()
      created.push(this)
    }
  }
  vi.stubGlobal('Image', Ctor)
  return created
}

interface Harness {
  engine: SparseListEngine
  itemCalls: { offset: number; limit: number }[]
  onClose: ReturnType<typeof vi.fn>
}

async function mountLightbox(options: {
  initialOffset?: number
  assetsForPage?: (offset: number, limit: number) => Asset[]
  exifImpl?: (id: number) => Promise<Record<string, string>>
  fetchBuckets?: () => Promise<Bucket[]>
  fetchItems?: (offset: number, limit: number) => Promise<Asset[]>
  shouldAutoRetry?: () => boolean
} = {}): Promise<Harness> {
  const { initialOffset = 0, assetsForPage = (offset, limit) => allReady(makeAssets(offset, limit)), exifImpl } = options
  // Default: the item has no EXIF (a rejected 404 fetch) unless overridden.
  exifMock.mockImplementation(exifImpl ?? (() => Promise.reject(new Error('404'))))
  const itemCalls: { offset: number; limit: number }[] = []
  const engine = new SparseListEngine(
    {
      fetchBuckets: options.fetchBuckets ?? (() => Promise.resolve(buckets)),
      shouldAutoRetry: options.shouldAutoRetry,
      fetchItems: (offset, limit) => {
        itemCalls.push({ offset, limit })
        return options.fetchItems?.(offset, limit) ?? Promise.resolve(assetsForPage(offset, limit))
      },
    },
    { gap: GAP, header: HEADER },
  )
  engines.push(engine)
  engine.open(fullFilter)
  await act(async () => {
    // Real timers (waitFor needs them): settle window + trailing microtasks.
    await new Promise((resolve) => setTimeout(resolve, 150))
  })
  const onClose = vi.fn()
  // Harness owns the open state exactly like the grid shell does: Esc (overlay
  // stack, VAL-LB-008) and the close button unmount the overlay for real.
  function Harness(): React.ReactElement | null {
    useGlobalKeys({ current: null })
    const [open, setOpen] = useState(true)
    onClose.mockImplementation(() => setOpen(false))
    return open ? <Lightbox engine={engine} initialOffset={initialOffset} onClose={onClose} /> : null
  }
  render(<Harness />)
  await waitFor(() => expect(document.querySelector('.lightbox')).toBeTruthy())
  return { itemCalls, onClose, engine }
}

function xlImg(): HTMLImageElement {
  const el = document.querySelector('.lightbox-img-xl') as HTMLImageElement | null
  if (!el) throw new Error('xl img missing')
  return el
}

function smImg(): HTMLImageElement | null {
  return document.querySelector('.lightbox-img-sm')
}

function exifEl(): HTMLElement | null {
  return document.querySelector('.lightbox-exif')
}

const engines: SparseListEngine[] = []
beforeEach(() => {
  appStore.setState(() => ({ density: 160, space: 'personal', accountName: 'test-account', authenticated: true }))
  clearExifCache()
  exifMock.mockReset()
})
afterEach(() => {
  cleanup()
  for (const engine of engines.splice(0)) engine.close()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** jsdom resolves img.src against its base URL — assert on the pathname. */
function srcPath(img: HTMLImageElement): string {
  return new URL(img.src).pathname
}

describe('slideshow', () => {
  it('waits for image readiness, advances at the chosen interval, and pauses on manual navigation', async () => {
    await mountLightbox()
    vi.useFakeTimers()
    try {
      fireEvent.click(document.querySelector('[aria-label="播放幻灯片"]')!)
      await act(async () => { vi.advanceTimersByTime(6000) })
      expect(srcPath(smImg()!)).toBe('/api/thumb/0/0_0/sm')
      fireEvent.load(smImg()!)
      await act(async () => { vi.advanceTimersByTime(4999) })
      expect(srcPath(smImg()!)).toBe('/api/thumb/0/0_0/sm')
      await act(async () => { vi.advanceTimersByTime(1) })
      expect(srcPath(smImg()!)).toBe('/api/thumb/1/1_0/sm')
      fireEvent.keyDown(window, { key: 'ArrowRight' })
      expect(document.querySelector('[aria-label="播放幻灯片"]')).toBeTruthy()
      expect(srcPath(smImg()!)).toBe('/api/thumb/2/2_0/sm')
    } finally { vi.useRealTimers() }
  })

  it('stops at the end, repeats only when selected, and pauses when hidden', async () => {
    await mountLightbox({ initialOffset: 399 })
    vi.useFakeTimers()
    try {
      fireEvent.load(smImg()!)
      fireEvent.keyDown(window, { key: ' ' })
      await act(async () => { vi.advanceTimersByTime(5000) })
      expect(document.querySelector('[aria-label="播放幻灯片"]')).toBeTruthy()
      fireEvent.click(document.querySelector('.lightbox-playback input')!)
      fireEvent.keyDown(window, { key: ' ' })
      await act(async () => { vi.advanceTimersByTime(5000) })
      expect(document.querySelector('.lightbox-count')?.textContent).toBe('1 / 400')
      vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
      fireEvent(document, new Event('visibilitychange'))
      expect(document.querySelector('[aria-label="播放幻灯片"]')).toBeTruthy()
    } finally { vi.restoreAllMocks(); vi.useRealTimers() }
  })
})

describe('open — sm first, xl swap, no original request (VAL-LB-001)', () => {
  it('renders the black overlay with the sm underlay and the xl swap target', async () => {
    await mountLightbox()
    expect(document.querySelector('.lightbox')).toBeTruthy()
    await waitFor(() => expect(smImg()).toBeTruthy())
    const sm = smImg() as HTMLImageElement
    expect(srcPath(sm)).toBe('/api/thumb/0/0_0/sm')
    expect(xlImg()).toBeTruthy() // initial XL starts before the settle window
    expect(xlImg().getAttribute('fetchpriority')).toBe('high')
    const xl = xlImg()
    expect(srcPath(xl)).toBe('/api/thumb/0/0_0/xl')
    // sm visible immediately; xl hidden until its load event (the swap).
    expect(xl.hidden).toBe(true)
    expect(sm.hidden).toBe(false)
    fireEvent.load(xl)
    expect(xl.hidden).toBe(false)
    expect(sm.hidden).toBe(true)
    fireEvent.error(xl)
    expect(xl.hidden).toBe(true)
    expect(sm.hidden).toBe(false)
  })

  it('retains the outgoing photo until the next preview loads', async () => {
    await mountLightbox()
    await waitFor(() => expect(smImg()).toBeTruthy())
    fireEvent.load(smImg() as HTMLImageElement)
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    await waitFor(() => expect(srcPath(smImg() as HTMLImageElement)).toBe('/api/thumb/1/1_0/sm'))
    const outgoing = document.querySelector('.lightbox-previous') as HTMLImageElement
    expect(srcPath(outgoing)).toBe('/api/thumb/0/0_0/sm')
    expect(outgoing.classList.contains('is-fading')).toBe(false)
    fireEvent.load(smImg() as HTMLImageElement)
    expect(outgoing.classList.contains('is-fading')).toBe(true)
    await waitFor(() => expect(document.querySelector('.lightbox-previous')).toBeNull())
  })

  it('never fetches the original for viewing (zero /api/original requests)', async () => {
    const fetchSpy = vi.fn((_input: RequestInfo | URL) => Promise.resolve(new Response('null', { status: 404 })))
    vi.stubGlobal('fetch', fetchSpy)
    await mountLightbox()
    await waitFor(() => expect(smImg()).toBeTruthy())
    await waitFor(() => expect(xlImg()).toBeTruthy())
    fireEvent.load(xlImg())
    const urls = fetchSpy.mock.calls.map((call) => String(call[0]))
    expect(urls.some((url) => url.includes('/api/original'))).toBe(false)
  })

  it("the xl swap uses the item's own cacheKey xl URL (D27: never a literal 1280 request)", async () => {
    await mountLightbox({ initialOffset: 250 })
    await waitFor(() => expect(srcPath(xlImg())).toBe('/api/thumb/250/250_0/xl'))
  })
})

describe('EXIF line (VAL-LB-002/003/004/005)', () => {
  const sonyMap = {
    Manufacturer: 'Sony',
    Model: 'ILCE-7M4',
    'Lens Model': 'FE 35mm F1.4 GM',
    'F Number': 'f/1.4',
    'Exposure Time': '1/250',
    ISO: '100',
  }

  it('fetches EXIF after the display settles, exact format, once per item', async () => {
    const exifCalls: number[] = []
    const h = await mountLightbox({
      exifImpl: (id) => {
        exifCalls.push(id)
        return Promise.resolve(sonyMap)
      },
    })
    void h
    await waitFor(() => expect(exifEl()?.textContent).toContain('Sony ILCE-7M4'))
    expect(exifCalls).toEqual([0])

    // Navigate away and back: still exactly one fetch for item 0 (cache).
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    await waitFor(() => expect(exifCalls).toEqual([0, 1]))
    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    await waitFor(() => expect(exifEl()?.textContent).toContain('Sony ILCE-7M4'))
    expect(exifCalls).toEqual([0, 1]) // no refetch of item 0
  })

  it('a fast navigation march fetches EXIF only for the settled item', async () => {
    const exifCalls: number[] = []
    await mountLightbox({
      exifImpl: (id) => {
        exifCalls.push(id)
        return Promise.resolve(sonyMap)
      },
    })
    await waitFor(() => expect(exifCalls).toEqual([0]))
    exifCalls.length = 0
    // March past several items quickly — none of them may fetch EXIF.
    for (const key of ['ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowRight']) {
      fireEvent.keyDown(window, { key })
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 30))
      })
    }
    expect(exifCalls).toEqual([])
    // Landing (settle) fetches only the final item.
    await waitFor(() => expect(exifCalls).toEqual([4]))
  })

  it('the EXIF line is visible by default and `i` toggles it without refetching', async () => {
    const exifCalls: number[] = []
    await mountLightbox({
      exifImpl: (id) => {
        exifCalls.push(id)
        return Promise.resolve(sonyMap)
      },
    })
    await waitFor(() => expect(exifEl()?.hidden).toBe(false))
    fireEvent.keyDown(window, { key: 'i' })
    expect(exifEl()?.hidden).toBe(true)
    fireEvent.keyDown(window, { key: 'i' })
    expect(exifEl()?.hidden).toBe(false)
    expect(exifCalls).toEqual([0])
  })

  it('renders no placeholder copy when EXIF is absent (video-style 404)', async () => {
    await mountLightbox({ exifImpl: () => Promise.reject(new Error('404')) })
    await waitFor(() => expect(exifEl()).toBeTruthy())
    const text = exifEl()!.textContent ?? ''
    expect(text).not.toContain('未知')
    expect(text).not.toContain('· ·')
  })
})

describe('keyboard (VAL-LB-006/008)', () => {
  it('→ advances, ← goes back, Esc closes via the overlay stack', async () => {
    const h = await mountLightbox()
    await waitFor(() => expect(xlImg().src).toContain('/api/thumb/0/'))
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    await waitFor(() => expect(xlImg().src).toContain('/api/thumb/1/'))
    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    await waitFor(() => expect(xlImg().src).toContain('/api/thumb/0/'))
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(document.querySelector('.lightbox')).toBeNull())
    expect(h.onClose).toHaveBeenCalledTimes(1)
  })

  it('← at the first item is a silent no-op (no wrap, no fetch, no error)', async () => {
    const h = await mountLightbox({ initialOffset: 0 })
    await waitFor(() => expect(xlImg().src).toContain('/api/thumb/0/'))
    const before = h.itemCalls.length
    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    expect(xlImg().src).toContain('/api/thumb/0/')
    expect(h.itemCalls.length).toBe(before)
  })

  it('→ at the last item of the set is a silent no-op with no page request', async () => {
    const h = await mountLightbox({ initialOffset: 399 })
    await waitFor(() => expect(xlImg().src).toContain('/api/thumb/399/'))
    const before = h.itemCalls.length
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(xlImg().src).toContain('/api/thumb/399/')
    expect(h.itemCalls.length).toBe(before)
  })

  it('blurs a focused input on open so keys act on the lightbox (VAL-LB-022 seam)', async () => {
    const input = document.createElement('input')
    document.body.appendChild(input)
    input.focus()
    await mountLightbox()
    expect(document.activeElement).not.toBe(input)
    input.remove()
  })
})

describe('page-edge navigation (VAL-LB-007)', () => {
  it('the edge item triggers the next-page fetch and navigation continues seamlessly', async () => {
    const h = await mountLightbox({ initialOffset: PAGE_SIZE - 1 }) // offset 199 = last of page 0
    await waitFor(() => expect(xlImg().src).toContain('/api/thumb/199/'))
    const before = h.itemCalls.length
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    // Exactly one additional page request (page 1), no duplicate burst.
    await waitFor(() => expect(h.itemCalls.length).toBe(before + 1))
    expect(h.itemCalls[h.itemCalls.length - 1]).toMatchObject({ offset: 200, limit: 200 })
    await waitFor(() => expect(xlImg().src).toContain('/api/thumb/200/'))
    // Continuing into the new page works and never re-requests page 1 (§6.3).
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    await waitFor(() => expect(xlImg().src).toContain('/api/thumb/201/'))
    expect(h.itemCalls.filter((call) => call.offset === 200).length).toBe(1)
  })
})

describe('±2 neighbor preload (VAL-LB-009/010)', () => {
  it('preloads xl for exactly the ±2 neighbors, none beyond', async () => {
    const created = stubImage()
    await mountLightbox({ initialOffset: 5 })
    const srcs = (): string[] => created.map((img) => new URL(img.src, window.location.origin).pathname)
    await waitFor(() => expect(srcs()).toHaveLength(4))
    expect(srcs()).toContain('/api/thumb/3/3_0/xl')
    expect(srcs()).toContain('/api/thumb/4/4_0/xl')
    expect(srcs()).toContain('/api/thumb/6/6_0/xl')
    expect(srcs()).toContain('/api/thumb/7/7_0/xl')
    expect(srcs().some((src) => src.includes('/api/thumb/5/'))).toBe(false)
    expect(srcs().some((src) => src.includes('/api/thumb/8/'))).toBe(false)
  })

  it('close clears every preload src and removes the overlay (VAL-LB-010)', async () => {
    const created = stubImage()
    await mountLightbox({ initialOffset: 5 })
    await waitFor(() => expect(created.length).toBe(4))
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(document.querySelector('.lightbox')).toBeNull())
    for (const img of created) expect(img.src).toBe('')
  })
})

describe('chrome (VAL-LB-011/012)', () => {
  it('shows the 原图 link, new tab, current item', async () => {
    await mountLightbox({ initialOffset: 3 })
    await waitFor(() => expect(xlImg().src).toContain('/api/thumb/3/'))
    const link = document.querySelector('.lightbox-original') as HTMLAnchorElement
    expect(link.textContent).toBe('原图')
    expect(link.target).toBe('_blank')
    expect(link.getAttribute('href')).toBe('/api/original/3')
  })

  it('arrows hide after ~2s idle and reappear on mouse move', async () => {
    await mountLightbox()
    const arrows = document.querySelector('.lightbox-arrows') as HTMLElement
    expect(arrows.classList.contains('is-hidden')).toBe(false)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 2100))
    })
    expect(arrows.classList.contains('is-hidden')).toBe(true)
    fireEvent.mouseMove(document.querySelector('.lightbox')!)
    expect(arrows.classList.contains('is-hidden')).toBe(false)
  }, 10_000)

  it('slideshow bar hides after idle, stays up on pointer activity, and is never hidden during a playback error', async () => {
    await mountLightbox()
    const bar = document.querySelector('.lightbox-playback') as HTMLElement
    expect(bar.classList.contains('is-hidden')).toBe(false)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 2100))
    })
    expect(bar.classList.contains('is-hidden')).toBe(true)
    fireEvent.pointerDown(document.querySelector('.lightbox')!)
    expect(bar.classList.contains('is-hidden')).toBe(false)
  }, 10_000)

  it('opening and photo transitions respect reduced motion', () => {
    expect(LIGHTBOX_CSS).toMatch(/animation:\s*lightbox-fade var\(--dur-3\)/)
    expect(LIGHTBOX_CSS).toMatch(/@media \(prefers-reduced-motion: reduce\)/)
    expect(LIGHTBOX_CSS).toMatch(/\.lightbox-previous \{[^}]*transition: opacity var\(--dur-2\)/)
    expect(LIGHTBOX_CSS).toMatch(/\.lightbox-previous \{\s*transition: none;\s*\}/)
  })
})

describe('broken thumbs (VAL-LB-013)', () => {
  it('broken sm still opens; broken xl shows the broken indication without crashing', async () => {
    await mountLightbox({
      initialOffset: 7,
      assetsForPage: (offset, limit) =>
        makeAssets(offset, limit).map((asset) => ({
          ...asset,
          thumb: { sm: false, m: false, xl: false },
        })),
    })
    // No sm underlay (never ready); xl attempted after settle → error → broken indication.
    expect(smImg()).toBeNull()
    await waitFor(() => expect(xlImg()).toBeTruthy())
    fireEvent.error(xlImg())
    await waitFor(() => expect(document.querySelector('.lightbox-broken')).toBeTruthy())
    // Navigable + closable, no crash.
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(document.querySelector('.lightbox')).toBeNull())
  })

  it('xl error with a healthy sm keeps the sm displayed (graceful swap failure)', async () => {
    await mountLightbox()
    await waitFor(() => expect(xlImg()).toBeTruthy())
    fireEvent.error(xlImg())
    expect(smImg()).toBeTruthy()
    expect(document.querySelector('.lightbox-broken')).toBeNull()
  })

  it('a fast march shows cached sm only; the xl fetches for the settled item', async () => {
    await mountLightbox()
    await waitFor(() => expect(xlImg()).toBeTruthy())
    // Four quick presses inside the settle window — no xl element churn.
    for (const key of ['ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowRight']) {
      fireEvent.keyDown(window, { key })
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 30))
      })
    }
    // Mid-march: the displayed sm is item 4's; the xl element is gone (not fetched).
    expect(srcPath(smImg() as HTMLImageElement)).toBe('/api/thumb/4/4_0/sm')
    expect(document.querySelector('.lightbox-img-xl')).toBeNull()
    // After settling, the xl appears for the landed item.
    await waitFor(() => expect(document.querySelector('.lightbox-img-xl')).toBeTruthy())
    expect(srcPath(xlImg())).toBe('/api/thumb/4/4_0/xl')
  })
})

describe('video lightbox (VAL-LB-014/015/019, video-live)', () => {
  function videoAssets(offset: number, count: number): Asset[] {
    return makeAssets(offset, count).map((asset) => ({
      ...asset,
      filename: `VID_${asset.id}.mp4`,
      type: 'video' as const,
      duration: 10,
    }))
  }

  it('advances only when a playing video ends and pauses on a media error', async () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
    const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
    try {
      await mountLightbox({ assetsForPage: videoAssets })
      fireEvent.click(document.querySelector('[aria-label="播放幻灯片"]')!)
      expect(play).toHaveBeenCalled()
      fireEvent.ended(document.querySelector('video')!)
      expect(document.querySelector('.lightbox-count')?.textContent).toBe('2 / 400')
      fireEvent.error(document.querySelector('video')!)
      expect(document.querySelector('[aria-label="播放幻灯片"]')?.hasAttribute('disabled')).toBe(true)
      expect(document.querySelector('.lightbox-playback [role="status"]')?.textContent).toContain('加载失败')
      expect(pause).toHaveBeenCalled()
    } finally { play.mockRestore(); pause.mockRestore() }
  })

  it('renders a gateway-streamed <video> with autoplay instead of the image stack (VAL-LB-014)', async () => {
    await mountLightbox({ assetsForPage: videoAssets })
    await waitFor(() => expect(document.querySelector('.lightbox-video')).toBeTruthy())
    const video = document.querySelector('.lightbox-video') as HTMLVideoElement
    // The source goes through the gateway's single video URL (Streaming +
    // fallback live server-side); playback attributes start it playing.
    expect(new URL(video.src).pathname).toBe('/api/video/0')
    expect(video.autoplay).toBe(true)
    expect(video.muted).toBe(true)
    expect(video.loop).toBe(false)
    // No sm/xl img stack for videos — the media branch replaces it.
    expect(smImg()).toBeNull()
    expect(document.querySelector('.lightbox-img-xl')).toBeNull()
    // 原图 still offered for videos (the original MP4 in a new tab).
    const link = document.querySelector('.lightbox-original') as HTMLAnchorElement
    expect(link.getAttribute('href')).toBe('/api/original/0')
  })

  it('a source load error degrades gracefully: broken indication, overlay + 原图 + navigation intact (VAL-LB-015)', async () => {
    const h = await mountLightbox({ assetsForPage: videoAssets })
    await waitFor(() => expect(document.querySelector('.lightbox-video')).toBeTruthy())
    fireEvent.error(document.querySelector('.lightbox-video')!)
    await waitFor(() => expect(document.querySelector('.lightbox-broken')).toBeTruthy())
    // The overlay is not torn down: chrome, link, and keyboard nav all live.
    expect(document.querySelector('.lightbox')).toBeTruthy()
    expect((document.querySelector('.lightbox-original') as HTMLAnchorElement).getAttribute('href')).toBe('/api/original/0')
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    await waitFor(() => expect((document.querySelector('.lightbox-video') as HTMLVideoElement).src).toContain('/api/video/1'))
    // Esc closes cleanly.
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(document.querySelector('.lightbox')).toBeNull())
    expect(h.onClose).toHaveBeenCalledTimes(1)
  })

  it('shows EXIF skip rules for videos: no 未知, no empty · · runs, date-only when EXIF is absent (VAL-LB-019)', async () => {
    await mountLightbox({ assetsForPage: videoAssets, exifImpl: () => Promise.reject(new Error('404')) })
    await waitFor(() => expect(exifEl()?.textContent).toBeTruthy())
    const text = exifEl()!.textContent ?? ''
    expect(text).not.toContain('未知')
    expect(text).not.toContain('· ·')
    // The date segment (from takenAt) still renders alone.
    expect(text).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/)
  })

  it('partial video EXIF (creation time only) renders only the real segments (VAL-LB-019)', async () => {
    await mountLightbox({
      assetsForPage: videoAssets,
      exifImpl: () => Promise.resolve({ 'Date and Time (original)': '2026:07:20 20:42:09' }),
    })
    await waitFor(() => expect(exifEl()?.textContent).toBeTruthy())
    const text = exifEl()!.textContent ?? ''
    expect(text).not.toContain('未知')
    expect(text).not.toContain('· ·')
    expect(text).not.toContain('Sony')
  })

  it('navigation into a photo item restores the image stack (mixed sets)', async () => {
    // Page: 0 = video, 1.. = photos — the media branch is per-item.
    await mountLightbox({
      assetsForPage: (offset, limit) => {
        const assets = allReady(makeAssets(offset, limit))
        return offset === 0 ? [videoAssets(0, 1)[0]!, ...assets.slice(1)] : assets
      },
    })
    await waitFor(() => expect(document.querySelector('.lightbox-video')).toBeTruthy())
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    await waitFor(() => expect(document.querySelector('.lightbox-img-xl')).toBeTruthy())
    expect(document.querySelector('.lightbox-video')).toBeNull()
  })
})


describe('navigation scheduling budgets', () => {
  it('returns to a displayed cached XL immediately even inside the repeat window', async () => {
    await mountLightbox()
    fireEvent.load(xlImg())
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    fireEvent.load(xlImg())
    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    expect(srcPath(xlImg())).toBe('/api/thumb/0/0_0/xl')
    expect(xlImg().hidden).toBe(false)
  })

  it('pauses on a selected page failure and allows a retry', async () => {
    const h = await mountLightbox({ initialOffset: 199 })
    const original = h.engine.ensurePage.bind(h.engine)
    vi.spyOn(h.engine, 'ensurePage').mockRejectedValueOnce(new Error('page failed'))
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    await waitFor(() => expect(document.querySelector('.lightbox-playback [role="status"]')).toBeTruthy())
    vi.mocked(h.engine.ensurePage).mockImplementation(original)
    fireEvent.click([...document.querySelectorAll('button')].find(button => button.textContent === '重试')!)
    await waitFor(() => expect(srcPath(xlImg())).toBe('/api/thumb/200/200_0/xl'))
    expect(document.querySelector('.lightbox-playback [role="status"]')).toBeNull()
  })

  it('uses the grid m preview at large density and starts isolated XL navigation immediately', async () => {
    appStore.setState(() => ({ density: 240 }))
    await mountLightbox()
    expect(srcPath(smImg()!)).toBe('/api/thumb/0/0_0/m')
    expect(srcPath(xlImg())).toBe('/api/thumb/0/0_0/xl')
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(srcPath(xlImg())).toBe('/api/thumb/1/1_0/xl')
  })

  it('retains overlapping low-priority preloads and immediately displays decoded neighbors during repeat', async () => {
    const created = stubImage()
    await mountLightbox({ initialOffset: 5 })
    await waitFor(() => expect(created).toHaveLength(4))
    expect(created.map(image => new URL(image.src, location.origin).pathname)).toEqual([
      '/api/thumb/6/6_0/xl', '/api/thumb/7/7_0/xl', '/api/thumb/4/4_0/xl', '/api/thumb/3/3_0/xl',
    ])
    expect(created.every(image => image.fetchPriority === 'low')).toBe(true)
    await act(async () => { for (const image of created) image.onload?.() })
    fireEvent.keyDown(window, { key: 'ArrowRight', repeat: true })
    expect(srcPath(xlImg())).toBe('/api/thumb/6/6_0/xl')
    expect(xlImg().hidden).toBe(false)
    expect(created[0]!.fetchPriority).toBe('high')
    await waitFor(() => expect(created).toHaveLength(6))
    expect(created[1]!.src).toContain('/api/thumb/7/')
    expect(created[2]!.src).toContain('/api/thumb/4/')
    expect(created[3]!.src).toBe('')
    expect(created.filter(image => image.src)).toHaveLength(5)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(created.every(image => image.src === '' && image.onload === null)).toBe(true)
  })

  it('bounds rapid-repeat XL/EXIF/preload work and cancels the pending settle on close', async () => {
    const created = stubImage()
    await mountLightbox()
    vi.useFakeTimers()
    try {
      for (let i = 0; i < 30; i++) {
        fireEvent.keyDown(window, { key: 'ArrowRight', repeat: true })
        expect(document.querySelector('.lightbox-img-xl')).toBeNull()
        await act(async () => { vi.advanceTimersByTime(20) })
      }
      expect(created).toHaveLength(0)
      expect(exifMock).not.toHaveBeenCalled()
      expect(srcPath(smImg()!)).toBe('/api/thumb/30/30_0/sm')
      fireEvent.keyDown(window, { key: 'Escape' })
      await act(async () => { vi.advanceTimersByTime(1000) })
      expect(created).toHaveLength(0)
      expect(exifMock).not.toHaveBeenCalled()
    } finally { vi.useRealTimers() }
  })

  it('prepares one edge page while idle and slideshow crosses without another metadata request', async () => {
    const created = stubImage()
    const h = await mountLightbox({ initialOffset: 199 })
    await waitFor(() => expect(h.itemCalls.filter(call => call.offset === 200)).toHaveLength(1))
    await waitFor(() => expect(created.some(image => image.src.includes('/api/thumb/200/'))).toBe(true))
    vi.useFakeTimers()
    try {
      fireEvent.load(xlImg())
      fireEvent.click(document.querySelector('[aria-label="播放幻灯片"]')!)
      await act(async () => { vi.advanceTimersByTime(5000) })
      expect(srcPath(xlImg())).toBe('/api/thumb/200/200_0/xl')
      expect(h.itemCalls.filter(call => call.offset === 200)).toHaveLength(1)
    } finally { vi.useRealTimers() }
  })

  it('does not start neighbor downloads when an edge page arrives after close', async () => {
    const created = stubImage()
    const h = await mountLightbox({ initialOffset: 199 })
    let resolvePage!: (assets: Asset[]) => void
    const ensure = vi.spyOn(h.engine, 'ensurePage').mockImplementation(() => new Promise(resolve => { resolvePage = resolve }))
    await waitFor(() => expect(ensure).toHaveBeenCalledWith(1, expect.any(AbortSignal), false))
    fireEvent.keyDown(window, { key: 'Escape' })
    const count = created.length
    await act(async () => { resolvePage(allReady(makeAssets(200, 200))) })
    expect(created).toHaveLength(count)
    expect(created.every(image => image.src === '')).toBe(true)
  })

  it('clears displayed EXIF and discards pending results when the session changes', async () => {
    let resolveOld!: (map: Record<string, string>) => void
    exifMock.mockReset()
    await mountLightbox({ exifImpl: () => new Promise(resolve => { resolveOld = resolve }) })
    await waitFor(() => expect(exifMock).toHaveBeenCalledTimes(1))
    const previous = resolveOld
    act(() => { appStore.setState(state => ({ sessionEpoch: state.sessionEpoch + 1 })) })
    await act(async () => { previous({ Manufacturer: 'Old session' }) })
    expect(exifEl()).toBeNull()
    await waitFor(() => expect(exifMock).toHaveBeenCalledTimes(2))
    await act(async () => { resolveOld({ Manufacturer: 'Current session' }) })
    expect(exifEl()?.textContent).toContain('Current session')
  })

  it('prepares the previous page after reverse navigation near its edge', async () => {
    const h = await mountLightbox({ initialOffset: 202 })
    const getPage = h.engine.getPage.bind(h.engine)
    vi.spyOn(h.engine, 'getPage').mockImplementation(page => page === 0 ? undefined : getPage(page))
    const ensure = vi.spyOn(h.engine, 'ensurePage')
    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    await waitFor(() => expect(ensure).toHaveBeenCalledWith(0, expect.any(AbortSignal), false))
    expect(ensure.mock.calls.filter(([page]) => page === 0)).toHaveLength(1)
  })

  it('ignores failed speculative pages and stale selected-page failures', async () => {
    let rejectPage!: (reason: Error) => void
    const h = await mountLightbox({ initialOffset: 199 })
    vi.spyOn(h.engine, 'ensurePage').mockImplementation(page => page === 1
      ? new Promise((_resolve, reject) => { rejectPage = reject })
      : Promise.resolve(h.engine.getPage(page) ?? []))
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    await act(async () => { rejectPage(new Error('late page failure')) })
    expect(document.querySelector('.lightbox-playback [role="status"]')).toBeNull()
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 270)) })
    await act(async () => { rejectPage(new Error('speculation failed')) })
    expect(document.querySelector('.lightbox-playback [role="status"]')).toBeNull()
  })

  it('discarded EXIF cannot replace the current item after navigation', async () => {
    let resolveOld!: (map: Record<string, string>) => void
    await mountLightbox({ exifImpl: id => id === 0
      ? new Promise(resolve => { resolveOld = resolve })
      : Promise.resolve({ Manufacturer: 'Current camera' }) })
    await waitFor(() => expect(exifMock).toHaveBeenCalledWith(0))
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    await waitFor(() => expect(exifEl()?.textContent).toContain('Current camera'))
    await act(async () => { resolveOld({ Manufacturer: 'Old camera' }) })
    expect(exifEl()?.textContent).toContain('Current camera')
  })
})


describe('lightbox visibility and session lifecycle', () => {
  it('hides before settle without starting EXIF or neighbors, and cancels them after settle', async () => {
    const preloads = stubImage()
    await mountLightbox()
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    act(() => { fireEvent(document, new Event('visibilitychange')) })
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 300)) })
    expect(exifMock).not.toHaveBeenCalled()
    expect(preloads).toHaveLength(0)
    hidden.mockReturnValue(false)
    visibility.mockReturnValue('visible')
    act(() => { fireEvent(document, new Event('visibilitychange')) })
    await waitFor(() => expect(exifMock).toHaveBeenCalledTimes(1))
    expect(preloads.some(image => image.src !== '')).toBe(true)
    hidden.mockReturnValue(true)
    visibility.mockReturnValue('hidden')
    act(() => { fireEvent(document, new Event('visibilitychange')) })
    expect(preloads.every(image => image.src === '')).toBe(true)
  })

  it('pauses autoplay video on hide before slideshow was ever started', async () => {
    await mountLightbox({ assetsForPage: (offset, limit) => allReady(makeAssets(offset, limit)).map(asset => ({ ...asset, type: 'video' })) })
    const video = document.querySelector('video')!
    expect(video.controls).toBe(true)
    const pause = vi.spyOn(video, 'pause').mockImplementation(() => {})
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    act(() => { fireEvent(document, new Event('visibilitychange')) })
    expect(pause).toHaveBeenCalled()
    expect(document.querySelector('[aria-label="播放幻灯片"]')).not.toBeNull()
  })

  it('restores an aborted selected page on return, once, outside the grid viewport', async () => {
    let resolveAborted!: (assets: Asset[]) => void
    let pageLoads = 0
    const h = await mountLightbox({ initialOffset: 199, fetchItems: (offset, limit) => {
      if (offset === 200 && ++pageLoads === 1) return new Promise(resolve => { resolveAborted = resolve })
      return Promise.resolve(allReady(makeAssets(offset, limit)))
    } })
    const ensure = vi.spyOn(h.engine, 'ensurePage')
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    await waitFor(() => expect(pageLoads).toBe(1))
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    await act(async () => { fireEvent(document, new Event('visibilitychange')) })
    expect(h.engine.getPage(1)).toBeUndefined()
    hidden.mockReturnValue(false)
    visibility.mockReturnValue('visible')
    await act(async () => { fireEvent(document, new Event('visibilitychange')) })
    await waitFor(() => expect(srcPath(xlImg())).toBe('/api/thumb/200/200_0/xl'))
    expect(pageLoads).toBe(2)
    expect(document.querySelector('.lightbox-count')?.textContent).toBe('201 / 400')
    fireEvent(document, new Event('visibilitychange'))
    expect(ensure.mock.calls.filter(([page]) => page === 1)).toHaveLength(2)
    await act(async () => { resolveAborted(allReady(makeAssets(200, 200))) })
    expect(srcPath(xlImg())).toBe('/api/thumb/200/200_0/xl')
    expect(document.querySelector('.lightbox-playback [role="status"]')).toBeNull()
  })

  it('preserves navigation 10 → 25 across inline re-login and clears old media/EXIF state', async () => {
    const preloads = stubImage()
    await mountLightbox({ initialOffset: 10, exifImpl: () => Promise.resolve({ Model: 'Before re-login' }) })
    for (let i = 0; i < 15; i++) fireEvent.keyDown(window, { key: 'ArrowRight', repeat: true })
    await waitFor(() => expect(exifEl()?.textContent).toContain('Before re-login'))
    fireEvent.load(xlImg())
    const oldPreloads = [...preloads]
    exifMock.mockResolvedValue({ Model: 'After re-login' })
    act(() => { appStore.setState(state => ({ sessionEpoch: state.sessionEpoch + 1 })) })
    expect(srcPath(xlImg())).toBe('/api/thumb/25/25_0/xl')
    expect(document.querySelector('.lightbox-count')?.textContent).toBe('26 / 400')
    expect(xlImg().hidden).toBe(true)
    expect(exifEl()).toBeNull()
    expect(oldPreloads.every(image => image.src === '')).toBe(true)
    await waitFor(() => expect(exifEl()?.textContent).toContain('After re-login'))
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(srcPath(xlImg())).toBe('/api/thumb/26/26_0/xl')
  })

  it.each(['account', 'space', 'logout'] as const)('closes and clears old media on %s change', async change => {
    const preloads = stubImage()
    const h = await mountLightbox({ initialOffset: 10 })
    await waitFor(() => expect(preloads).toHaveLength(4))
    act(() => {
      if (change === 'account') appStore.setState(() => ({ accountName: 'other-account' }))
      else if (change === 'space') appStore.setState(() => ({ space: 'shared' }))
      else appStore.setState(() => ({ authenticated: false }))
    })
    expect(h.onClose).toHaveBeenCalledTimes(1)
    expect(document.querySelector('.lightbox')).toBeNull()
    expect(preloads.every(image => image.src === '')).toBe(true)
  })
})


describe('selected demand across stale bucket refresh', () => {
  it.each([false, true])('restores offset 400 after 1000 → 1001 refresh; terminal failure=%s', async fail => {
    let bucketReads = 0
    let resolveRefresh!: (buckets: Bucket[]) => void
    let selectedReads = 0
    const h = await mountLightbox({ initialOffset: 400,
      fetchBuckets: () => ++bucketReads === 1
        ? Promise.resolve([{ year: 2024, month: 1, count: 1000 }])
        : new Promise(resolve => { resolveRefresh = resolve }),
      shouldAutoRetry: () => false,
      fetchItems: (offset, limit) => {
        if (offset !== 400) return Promise.resolve(allReady(makeAssets(offset, limit)))
        selectedReads++
        if (selectedReads < 3) return new Promise(() => {})
        return fail ? Promise.reject(new Error('terminal page failure')) : Promise.resolve(allReady(makeAssets(offset, limit)))
      },
    })
    await waitFor(() => expect(selectedReads).toBe(1))
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    await act(async () => { fireEvent(document, new Event('visibilitychange')) })
    const now = Date.now()
    vi.spyOn(Date, 'now').mockReturnValue(now + 61_000)
    hidden.mockReturnValue(false)
    visibility.mockReturnValue('visible')
    await act(async () => { fireEvent(document, new Event('visibilitychange')) })
    await waitFor(() => expect(selectedReads).toBe(2))
    expect(h.engine.getPage(2)).toBeUndefined()
    await act(async () => { resolveRefresh([{ year: 2024, month: 1, count: 1001 }]) })
    await waitFor(() => expect(selectedReads).toBe(3))
    if (fail) {
      await waitFor(() => expect(document.querySelector('.lightbox-playback [role="status"]')).toBeTruthy())
      // Another page notification and settle timers cannot turn failure into a loop.
      await act(async () => { await h.engine.ensurePage(1) })
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 300)) })
      expect(selectedReads).toBe(3)
    } else {
      await waitFor(() => expect(srcPath(xlImg())).toBe('/api/thumb/400/400_0/xl'))
      expect(h.engine.getPage(2)?.[0]?.id).toBe(400)
      expect(document.querySelector('.lightbox-count')?.textContent).toBe('401 / 1001')
    }
  })
})
