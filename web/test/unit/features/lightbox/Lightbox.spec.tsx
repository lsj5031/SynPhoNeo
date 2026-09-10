import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import React, { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { SparseListEngine } from '../../../../src/features/timeline/engine'
import { GAP, HEADER, PAGE_SIZE } from '../../../../src/features/timeline/layout'
import { Lightbox } from '../../../../src/features/lightbox/Lightbox'
import { clearExifCache } from '../../../../src/features/lightbox/exifCache'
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
}

/** Stubs the global Image so xl preloads are observable (jsdom never loads). */
function stubImage(): FakeImage[] {
  const created: FakeImage[] = []
  const Ctor = class {
    src = ''
    constructor() {
      created.push(this as unknown as FakeImage)
    }
  }
  vi.stubGlobal('Image', Ctor)
  return created
}

interface Harness {
  itemCalls: { offset: number; limit: number }[]
  onClose: ReturnType<typeof vi.fn>
}

async function mountLightbox(options: {
  initialOffset?: number
  assetsForPage?: (offset: number, limit: number) => Asset[]
  exifImpl?: (id: number) => Promise<Record<string, string>>
} = {}): Promise<Harness> {
  const { initialOffset = 0, assetsForPage = (offset, limit) => allReady(makeAssets(offset, limit)), exifImpl } = options
  // Default: the item has no EXIF (a rejected 404 fetch) unless overridden.
  exifMock.mockImplementation(exifImpl ?? (() => Promise.reject(new Error('404'))))
  const itemCalls: { offset: number; limit: number }[] = []
  const engine = new SparseListEngine(
    {
      fetchBuckets: () => Promise.resolve(buckets),
      fetchItems: (offset, limit) => {
        itemCalls.push({ offset, limit })
        return Promise.resolve(assetsForPage(offset, limit))
      },
    },
    { gap: GAP, header: HEADER },
  )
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
  return { itemCalls, onClose }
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

beforeEach(() => {
  clearExifCache()
  exifMock.mockReset()
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

/** jsdom resolves img.src against its base URL — assert on the pathname. */
function srcPath(img: HTMLImageElement): string {
  return new URL(img.src).pathname
}

describe('open — sm first, xl swap, no original request (VAL-LB-001)', () => {
  it('renders the black overlay with the sm underlay and the xl swap target', async () => {
    await mountLightbox()
    expect(document.querySelector('.lightbox')).toBeTruthy()
    await waitFor(() => expect(smImg()).toBeTruthy())
    const sm = smImg() as HTMLImageElement
    expect(srcPath(sm)).toBe('/api/thumb/0/0_0/sm')
    await waitFor(() => expect(xlImg()).toBeTruthy()) // xl mounts at the nav settle
    const xl = xlImg()
    expect(srcPath(xl)).toBe('/api/thumb/0/0_0/xl')
    // sm visible immediately; xl hidden until its load event (the swap).
    expect(xl.hidden).toBe(true)
    fireEvent.load(xl)
    expect(xl.hidden).toBe(false)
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
    const srcs = (): string[] => created.map((img) => img.src)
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

  it('the ONLY animation is the 120ms open fade, reduced-motion aware', () => {
    expect(LIGHTBOX_CSS).toMatch(/animation:\s*lightbox-fade 120ms/)
    expect(LIGHTBOX_CSS).toMatch(/@media \(prefers-reduced-motion: reduce\)/)
    expect(LIGHTBOX_CSS).not.toMatch(/transition:/)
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

  it('renders a gateway-streamed <video> with autoplay instead of the image stack (VAL-LB-014)', async () => {
    await mountLightbox({ assetsForPage: videoAssets })
    await waitFor(() => expect(document.querySelector('.lightbox-video')).toBeTruthy())
    const video = document.querySelector('.lightbox-video') as HTMLVideoElement
    // The source goes through the gateway's single video URL (Streaming +
    // fallback live server-side); playback attributes start it playing.
    expect(new URL(video.src).pathname).toBe('/api/video/0')
    expect(video.autoplay).toBe(true)
    expect(video.muted).toBe(true)
    expect(video.loop).toBe(true)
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
