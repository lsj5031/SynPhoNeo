import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { originalUrl, thumbUrl, videoUrl } from '../../api/client'
import type { Asset, ExifMap } from '../../api/types'
import { BrokenIcon } from '../../ui/BrokenIcon'
import { pushOverlay } from '../../app/overlays'
import { useAppStore } from '../../app/store'
import type { SparseListEngine } from '../timeline/engine'
import { PAGE_SIZE } from '../timeline/layout'
import { fetchExifOnce } from './exifCache'
import { formatExifLine } from './exifLine'
import './lightbox.css'

/**
 * Lightbox overlay (PRD §5.6/§7.6, architecture §5.2): full-screen black,
 * the grid-loaded `sm` visible immediately and swapped by `xl` (short side
 * 1280 — D27 caps it at the original's short side) the moment it loads.
 * NEVER requests the original for viewing — 「原图」 is a new-tab link.
 *
 * Navigation walks the GLOBAL takentime-desc order of the current result set
 * (the sparse engine's page cache — shared with the grid): `←→` cross month
 * sections and fetch the next page at the loaded edge per §5.2, silent no-op
 * at the set ends. ±2 neighbor xl preloads; close clears every xl src and
 * cancels pending preloads. The EXIF line is fetched AFTER open (session
 * cache, once per item) and never blocks the image. Keys: ← → Esc i.
 * The only animation is the 120ms open fade (prefers-reduced-motion aware).
 *
 * Video/live (PRD §5.6, video-live): a `video`/`live` item renders a muted
 * autoplaying looped `<video>` through the gateway-streamed source
 * (`/api/video/:id` — Streaming with the recorded Download fallback, M0
 * probe/API_MAP §4.5) instead of the sm/xl image stack; a load error (the
 * 404 degradation path) surfaces the muted broken indication while the
 * overlay, navigation and 「原图」 stay fully usable (VAL-LB-015). Live opens
 * photo-like by the same branch (D29: no live items exist on this build —
 * the video leg is unreachable there; verified via the video legs).
 */

export interface LightboxProps {
  /** The timeline's engine — page cache, layout totals, and page loads. */
  engine: SparseListEngine
  /** Global offset (takentime-desc) of the clicked cell. */
  initialOffset: number
  onClose: () => void
}

type XlStatus = 'loading' | 'ok' | 'error'

const PRELOAD_DELTAS = [-2, -1, 1, 2] as const

/** Chrome (arrows) hide after 2s of no mouse movement (VAL-LB-012). */
const CHROME_IDLE_MS = 2000

/**
 * EXIF fetch and ±2 preloads settle behind this window: fast ←/→ marches
 * must not queue a NAS call per skipped item (NAS discipline §1.1) — only
 * the item the user actually lands on fetches, still well after the image
 * is visible (§5.6).
 */
const NAV_SETTLE_MS = 250

export function Lightbox({ engine, initialOffset, onClose }: LightboxProps) {
  // The NAS space rides every media/EXIF URL (audit issue 3): a shared item id
  // and a personal item id are different photos, so the gateway must be told.
  const space = useAppStore((state) => state.space)
  const [offset, setOffset] = useState(initialOffset)
  const offsetRef = useRef(offset)
  offsetRef.current = offset

  const [showExif, setShowExif] = useState(true)
  const [exifState, setExifState] = useState<{ id: number; map: ExifMap | null } | null>(null)
  const [xlState, setXlState] = useState<{ id: number; status: XlStatus }>({ id: -1, status: 'loading' })
  const [smErroredId, setSmErroredId] = useState<number | null>(null)
  /** The video item whose streaming source failed (404 degradation, VAL-LB-015). */
  const [videoErroredId, setVideoErroredId] = useState<number | null>(null)
  const [chromeVisible, setChromeVisible] = useState(true)

  // The engine notifies when a page lands — the snapshot re-reads the cache
  // so navigation into a fetching page resolves the instant it arrives.
  const subscribe = useCallback((listener: () => void) => engine.subscribe(listener), [engine])
  const page = useSyncExternalStore(
    subscribe,
    () => engine.getPage(Math.floor(offsetRef.current / PAGE_SIZE)),
  )
  const asset = page?.[offset % PAGE_SIZE]
  // While the target page is still fetching, keep showing the last item
  // instead of blanking (§5.6: navigation continues without stutter).
  const lastAssetRef = useRef<Asset | null>(null)
  if (asset !== undefined) lastAssetRef.current = asset
  const display: Asset | null = asset ?? lastAssetRef.current
  const displayId = display?.id ?? null

  const totalItems = engine.getLayout()?.totalItems ?? 0
  const xlStatus: XlStatus = xlState.id === displayId ? xlState.status : 'loading'
  const smOk = display !== null && display.thumb.sm && smErroredId !== display.id
  // Video/live items render the <video> branch instead of the image stack.
  const isMediaItem = display !== null && (display.type === 'video' || display.type === 'live')

  /** ±1 in the global set; silent no-op at the ends (no wrap, §7.6). */
  const go = useCallback(
    (delta: 1 | -1): void => {
      const total = engine.getLayout()?.totalItems ?? 0
      const next = offsetRef.current + delta
      if (next < 0 || next >= total) return
      setOffset(next)
      void engine.ensurePage(Math.floor(next / PAGE_SIZE)).catch(() => {
        // Load failure: stay put; the grid's error surface owns toasts (§7.7).
      })
    },
    [engine],
  )

  // Esc closes through the global overlay stack (§7.8, VAL-UI-015).
  useEffect(() => pushOverlay(onClose), [onClose])

  // A focused input behind the overlay would swallow the lightbox keys —
  // blur on open so ←/→/i/Esc act on the lightbox immediately (VAL-LB-022).
  useEffect(() => {
    const active = document.activeElement
    if (active instanceof HTMLElement) active.blur()
  }, [])

  // Robustness seam: in the grid flow the page is already cached (the cell
  // was rendered from it); ensure it in case the open path raced a refresh.
  useEffect(() => {
    void engine.ensurePage(Math.floor(initialOffset / PAGE_SIZE)).catch(() => {})
  }, [engine, initialOffset])

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if (event.defaultPrevented) return
      if (isTypingTarget(event.target)) return
      if (event.key === 'ArrowLeft') {
        event.preventDefault()
        go(-1)
      } else if (event.key === 'ArrowRight') {
        event.preventDefault()
        go(1)
      } else if (event.key === 'i' || event.key === 'I') {
        setShowExif((value) => !value)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [go])

  // EXIF AFTER open, non-blocking (PRD §5.6): the image renders first; the
  // session cache keeps it to one fetch per item id (VAL-LB-002). The settle
  // window skips fetches for items a fast navigation only passes through.
  const [settled, setSettled] = useState<{ id: number | null; offset: number } | null>(null)
  useEffect(() => {
    const handle = window.setTimeout(() => {
      setSettled({ id: displayId, offset: offsetRef.current })
    }, NAV_SETTLE_MS)
    return () => window.clearTimeout(handle)
  }, [displayId])

  useEffect(() => {
    if (settled === null) return
    const settledId = settled.id
    if (settledId === null) return
    let cancelled = false
    fetchExifOnce(settledId, space).then((map) => {
      if (!cancelled) setExifState({ id: settledId, map })
    })
    return () => {
      cancelled = true
    }
  }, [settled, space])

  // ±2 neighbor xl preloads (PRD §5.6) — ready thumbs only, never beyond the
  // window, and only once the navigation settles (a fast march skips them).
  // Cleanup empties every src so closing cancels pending downloads.
  const preloadsRef = useRef<Map<number, HTMLImageElement>>(new Map())
  const settledOffset = settled?.offset ?? initialOffset
  useEffect(() => {
    const preloads = preloadsRef.current
    if (settled?.id == null) return
    for (const delta of PRELOAD_DELTAS) {
      const neighborOffset = settledOffset + delta
      if (neighborOffset < 0 || neighborOffset >= totalItems) continue
      const neighbor = engine.getPage(Math.floor(neighborOffset / PAGE_SIZE))?.[neighborOffset % PAGE_SIZE]
      if (neighbor === undefined || !neighbor.thumb.xl) continue
      const image = new Image()
      image.src = thumbUrl(neighbor.id, neighbor.cacheKey, 'xl', space)
      preloads.set(neighborOffset, image)
    }
    return () => {
      for (const image of preloads.values()) image.src = ''
      preloads.clear()
    }
  }, [settled, settledOffset, engine, totalItems, space])

  // Chrome reveal: visible on open and on mouse move, hidden after 2s idle.
  const hideTimerRef = useRef<number | null>(null)
  const pokeChrome = useCallback(() => {
    setChromeVisible(true)
    if (hideTimerRef.current !== null) window.clearTimeout(hideTimerRef.current)
    hideTimerRef.current = window.setTimeout(() => setChromeVisible(false), CHROME_IDLE_MS)
  }, [])
  useEffect(() => {
    pokeChrome()
    return () => {
      if (hideTimerRef.current !== null) window.clearTimeout(hideTimerRef.current)
    }
  }, [pokeChrome])

  const exifReady = exifState !== null && exifState.id === displayId
  const exifLine = display !== null && exifReady ? formatExifLine(display, exifState.map) : null

  // The xl fetch follows the SETTLED item: a fast ←/→ march shows the cached
  // sm of the items passing by and fetches the xl only where the user lands
  // (NAS discipline — every displayed xl is immutable-cached either way).
  const xlSettled = display !== null && settled !== null && settled.id === displayId

  return (
    <div className="lightbox" role="dialog" aria-label="照片查看" onMouseMove={pokeChrome}>
      {display !== null && (
        <div className="lightbox-stage">
          {isMediaItem ? (
            <video
              key={display.id}
              className={`lightbox-video${videoErroredId === display.id ? ' is-broken' : ''}`}
              src={videoUrl(display.id, space)}
              // Muted autoplay loop: playback starts without a user gesture
              // (VAL-LB-014 asserts playing state right after open) and the
              // lightbox has no scrubber UI of its own on this build.
              autoPlay
              muted
              loop
              playsInline
              aria-label={display.filename}
              onError={() => setVideoErroredId(display.id)}
            />
          ) : (
            <>
              {smOk && (
                <img
                  className="lightbox-img-sm"
                  src={thumbUrl(display.id, display.cacheKey, 'sm', space)}
                  alt={display.filename}
                  onError={() => setSmErroredId(display.id)}
                />
              )}
              {xlSettled && (
                <img
                  className="lightbox-img-xl"
                  src={thumbUrl(display.id, display.cacheKey, 'xl', space)}
                  alt={display.filename}
                  hidden={xlStatus !== 'ok'}
                  ref={(el) => {
                    // Cached xl images can be complete before the load event —
                    // cover the swap the moment the element is there.
                    if (el !== null && el.complete && el.naturalWidth > 0 && xlStatus !== 'ok') {
                      setXlState({ id: display.id, status: 'ok' })
                    }
                  }}
                  onLoad={() => setXlState({ id: display.id, status: 'ok' })}
                  onError={() => setXlState({ id: display.id, status: 'error' })}
                />
              )}
              {xlStatus === 'error' && !smOk && (
                <span className="lightbox-broken" role="img" aria-label="图片无法显示">
                  <BrokenIcon />
                </span>
              )}
            </>
          )}
          {isMediaItem && videoErroredId === display.id && (
            <span className="lightbox-broken" role="img" aria-label="视频无法播放">
              <BrokenIcon />
            </span>
          )}
        </div>
      )}
      <div className={`lightbox-arrows${chromeVisible ? '' : ' is-hidden'}`}>
        <button type="button" className="lightbox-arrow" aria-label="上一张" onClick={() => go(-1)}>
          ‹
        </button>
        <button type="button" className="lightbox-arrow" aria-label="下一张" onClick={() => go(1)}>
          ›
        </button>
      </div>
      <button type="button" className="lightbox-close" aria-label="关闭" onClick={onClose}>
        ×
      </button>
      {display !== null && (
        <>
          {totalItems > 0 && (
            <span className="lightbox-count">
              {offset + 1} / {totalItems}
            </span>
          )}
          <a className="lightbox-original" href={originalUrl(display.id, space)} target="_blank" rel="noopener noreferrer">
            原图
          </a>
        </>
      )}
      {exifLine !== null && (
        <div className="lightbox-exif" hidden={!showExif}>
          {exifLine}
        </div>
      )}
    </div>
  )
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return (
    target.tagName === 'INPUT' ||
    target.tagName === 'TEXTAREA' ||
    target.tagName === 'SELECT' ||
    target.isContentEditable
  )
}
