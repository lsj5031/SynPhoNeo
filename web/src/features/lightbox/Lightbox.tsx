import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { originalUrl, thumbUrl, videoUrl } from '../../api/client'
import type { Asset, ExifMap } from '../../api/types'
import { BrokenIcon } from '../../ui/BrokenIcon'
import { pushOverlay } from '../../app/overlays'
import { useAppStore } from '../../app/store'
import type { SparseListEngine } from '../timeline/engine'
import { PAGE_SIZE } from '../timeline/layout'
import { tierForCell } from '../timeline/TimelineGrid'
import { fetchExifOnce } from './exifCache'
import { formatExifLine } from './exifLine'
import './lightbox.css'

/**
 * Lightbox overlay (PRD §5.6/§7.6, architecture §5.2): full-screen black,
 * the grid-loaded preview visible immediately and swapped by `xl` (short side
 * 1280 — D27 caps it at the original's short side) the moment it loads.
 * NEVER requests the original for viewing — 「原图」 is a new-tab link.
 *
 * Navigation walks the GLOBAL takentime-desc order of the current result set
 * (the sparse engine's page cache — shared with the grid): `←→` cross month
 * sections and fetch the next page at the loaded edge per §5.2, silent no-op
 * at the set ends. ±2 neighbor xl preloads; close clears every xl src and
 * cancels pending preloads. The EXIF line is fetched AFTER open (session
 * cache, once per item) and never blocks the image. Keys: ← → Esc i.
 * Photo navigation crossfades over 180ms; reduced-motion disables the fade.
 *
 * Video/live (PRD §5.6, video-live): a `video`/`live` item renders a muted
 * autoplaying `<video>` through the gateway-streamed source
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

type Preload = { image: HTMLImageElement; ready: boolean }

/** Chrome (arrows) hide after 2s of no mouse movement (VAL-LB-012). */
const CHROME_IDLE_MS = 2000

/**
 * EXIF fetch and ±2 preloads settle behind this window: fast ←/→ marches
 * must not queue a NAS call per skipped item (NAS discipline §1.1) — only
 * the item the user actually lands on fetches, still well after the image
 * is visible (§5.6).
 */
const NAV_SETTLE_MS = 250

export function Lightbox(props: LightboxProps) {
  const identity = useAppStore(state => JSON.stringify([state.space, state.accountName, state.authenticated]))
  const sessionEpoch = useAppStore(state => state.sessionEpoch)
  const openedIdentity = useRef(identity)
  const [offset, setOffset] = useState(props.initialOffset)
  const identityChanged = identity !== openedIdentity.current
  // Account/space changes must never display metadata from the old engine.
  useEffect(() => {
    if (identityChanged) props.onClose()
  }, [identityChanged, props.onClose])
  if (identityChanged) return null
  // Re-login discards media/EXIF state, but retains the user's current position.
  return <LightboxSession key={sessionEpoch} {...props} offset={offset} setOffset={setOffset} />
}

function LightboxSession({ engine, onClose, offset, setOffset }: LightboxProps & {
  offset: number
  setOffset: (offset: number) => void
}) {
  // The NAS space rides every media/EXIF URL (audit issue 3): a shared item id
  // and a personal item id are different photos, so the gateway must be told.
  const space = useAppStore((state) => state.space)
  const density = useAppStore((state) => state.density)
  const reloginOpen = useAppStore(state => state.reloginOpen)
  const dialogRef = useRef<HTMLDialogElement>(null)
  const selectedDemand = useRef<AbortController | null>(null)
  const demandedPage = useRef<number | null>(null)
  const [visible, setVisible] = useState(!document.hidden)
  const preloadsRef = useRef<Map<string, Preload>>(new Map())
  const direction = useRef<1 | -1>(1)
  const lastNavigation = useRef(-Infinity)
  const [deferXl, setDeferXl] = useState(false)
  const offsetRef = useRef(offset)
  offsetRef.current = offset

  const [playing, setPlaying] = useState(false)
  const [intervalSeconds, setIntervalSeconds] = useState(5)
  const [repeat, setRepeat] = useState(false)
  const [playbackError, setPlaybackError] = useState(false)
  const [retryVersion, setRetryVersion] = useState(0)
  const playbackStarted = useRef(false)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const [showExif, setShowExif] = useState(true)
  const [exifState, setExifState] = useState<{ id: number; map: ExifMap | null } | null>(null)
  const [xlState, setXlState] = useState<{ id: number; status: XlStatus }>({ id: -1, status: 'loading' })
  const [smErroredId, setSmErroredId] = useState<number | null>(null)
  /** The video item whose streaming source failed (404 degradation, VAL-LB-015). */
  const [videoErroredId, setVideoErroredId] = useState<number | null>(null)
  const [chromeVisible, setChromeVisible] = useState(true)
  const loadedPhoto = useRef<string | null>(null)
  const [previousPhoto, setPreviousPhoto] = useState<string | null>(null)
  const [smLoadedId, setSmLoadedId] = useState<number | null>(null)

  // The engine notifies when a page lands — the snapshot re-reads the cache
  // so navigation into a fetching page resolves the instant it arrives.
  const subscribe = useCallback((listener: () => void) => engine.subscribe(listener), [engine])
  const page = useSyncExternalStore(
    subscribe,
    () => engine.getPage(Math.floor(offsetRef.current / PAGE_SIZE)),
  )
  // Page snapshots can remain undefined throughout an abort/refresh race.
  // Observe layout replacement too so selected demand survives invalidation.
  const layout = useSyncExternalStore(subscribe, () => engine.getLayout())
  const asset = page?.[offset % PAGE_SIZE]
  // While the target page is still fetching, keep showing the last item
  // instead of blanking (§5.6: navigation continues without stutter).
  const lastAssetRef = useRef<Asset | null>(null)
  if (asset !== undefined) lastAssetRef.current = asset
  const display: Asset | null = asset ?? lastAssetRef.current
  const displayId = display?.id ?? null

  const totalItems = layout?.totalItems ?? 0
  const xlUrl = display ? thumbUrl(display.id, display.cacheKey, 'xl', space) : ''
  const prefetched = preloadsRef.current.get(xlUrl)?.ready === true
  const xlStatus: XlStatus = xlState.id === displayId ? xlState.status : prefetched ? 'ok' : 'loading'
  const previewTier = tierForCell(density)
  const smOk = display !== null && display.thumb[previewTier] && smErroredId !== display.id
  // Video/live items render the <video> branch instead of the image stack.
  const isMediaItem = display !== null && (display.type === 'video' || display.type === 'live')

  const requestSelected = useCallback((page: number, force = false) => {
    if (!force && demandedPage.current === page && selectedDemand.current && !selectedDemand.current.signal.aborted) return
    selectedDemand.current?.abort()
    const controller = new AbortController()
    selectedDemand.current = controller
    demandedPage.current = page
    void engine.ensurePage(page, controller.signal).catch(() => {
      if (controller.signal.aborted) return
      setPlaying(false)
      setPlaybackError(true)
    })
  }, [engine])

  const moveTo = useCallback((next: number, rapid = false): void => {
    direction.current = next < offsetRef.current ? -1 : 1
    setDeferXl(rapid)
    setPlaybackError(false)
    setPreviousPhoto(loadedPhoto.current)
    setSmLoadedId(null)
    offsetRef.current = next
    setOffset(next)
    requestSelected(Math.floor(next / PAGE_SIZE))
  }, [requestSelected, setOffset])

  const go = useCallback((delta: 1 | -1, repeatKey = false): void => {
    setPlaying(false)
    const next = offsetRef.current + delta
    if (next >= 0 && next < (engine.getLayout()?.totalItems ?? 0)) {
      const now = performance.now()
      const rapid = repeatKey || now - lastNavigation.current < NAV_SETTLE_MS
      lastNavigation.current = now
      moveTo(next, rapid)
    }
  }, [engine, moveTo])

  const advance = useCallback((): void => {
    const total = engine.getLayout()?.totalItems ?? 0
    const next = offsetRef.current + 1
    if (next < total) moveTo(next)
    else if (repeat && total > 1) moveTo(0)
    else setPlaying(false)
  }, [engine, moveTo, repeat])

  const togglePlayback = useCallback(() => {
    if (!document.hidden && !playbackError) { playbackStarted.current = true; setPlaying(value => !value) }
  }, [playbackError])

  useEffect(() => {
    let wasHidden = document.hidden
    const resumeSelected = () => {
      if (document.hidden) {
        wasHidden = true
        setVisible(false)
        selectedDemand.current?.abort()
        playbackStarted.current = true
        videoRef.current?.pause()
        setPlaying(false)
        return
      }
      if (!wasHidden) return
      wasHidden = false
      setVisible(true)
    }
    document.addEventListener('visibilitychange', resumeSelected)
    return () => document.removeEventListener('visibilitychange', resumeSelected)
  }, [engine])

  // Esc closes through the global overlay stack (§7.8, VAL-UI-015).
  useEffect(() => pushOverlay(onClose), [onClose])

  // Native modal focus, inert background, and trigger restoration.
  useEffect(() => {
    const trigger = document.activeElement
    const dialog = dialogRef.current!
    if (dialog.showModal) dialog.showModal()
    else dialog.open = true
    dialog.focus()
    return () => {
      dialog.close?.()
      selectedDemand.current?.abort()
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus()
    }
  }, [])

  // A refreshed bucket layout can cancel the visibility-return request and
  // clear pages. Reassert selection once per layout replacement, including
  // when its page was already missing. Rejections do not change this trigger.
  useEffect(() => {
    const selected = offsetRef.current
    if (!visible || !layout || selected >= layout.totalItems || engine.getPage(Math.floor(selected / PAGE_SIZE))) return
    requestSelected(Math.floor(selected / PAGE_SIZE), true)
  }, [engine, layout, visible, requestSelected])

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if (event.defaultPrevented) return
      if (reloginOpen) return
      if (event.key === 'Tab') {
        const controls = [...dialogRef.current!.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input, select, video[controls]')].filter(element => element.getClientRects().length > 0)
        const target = event.shiftKey ? controls.at(-1) : controls[0]
        const boundary = event.shiftKey ? controls[0] : controls.at(-1)
        if (target && document.activeElement === boundary) { event.preventDefault(); target.focus() }
        return
      }
      if (event.target instanceof HTMLElement && event.target.closest('video')) return
      if (isTypingTarget(event.target)) return
      if (event.key === 'ArrowLeft') {
        event.preventDefault()
        go(-1, event.repeat)
      } else if (event.key === 'ArrowRight') {
        event.preventDefault()
        go(1, event.repeat)
      } else if (event.code === 'Space' || event.key === ' ') {
        // Focused buttons retain native Space activation (avoid toggling twice).
        if (event.target instanceof HTMLElement && event.target.closest('button, a')) return
        event.preventDefault()
        if (!event.repeat) togglePlayback()
      } else if (event.key === 'i' || event.key === 'I') {
        setShowExif((value) => !value)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [go, togglePlayback, reloginOpen])

  // EXIF AFTER open, non-blocking (PRD §5.6): the image renders first; the
  // bounded session cache reuses recent item reads (VAL-LB-002). The settle
  // window skips fetches for items a fast navigation only passes through.
  const [settled, setSettled] = useState<{ id: number | null; offset: number } | null>(null)
  useEffect(() => {
    if (!visible || asset === undefined) return
    const handle = window.setTimeout(() => {
      setDeferXl(false)
      setSettled({ id: displayId, offset })
    }, NAV_SETTLE_MS)
    return () => window.clearTimeout(handle)
  }, [displayId, offset, asset, visible])

  useEffect(() => {
    if (!visible || settled === null || settled.offset !== offset || settled.id !== displayId) return
    const settledId = settled.id
    if (settledId === null) return
    let cancelled = false
    const controller = new AbortController()
    fetchExifOnce(settledId, space, controller.signal).then((map) => {
      if (!cancelled) setExifState({ id: settledId, map })
    })
    return () => {
      cancelled = true
      controller.abort()
    }
  }, [settled, space, offset, displayId, visible])

  // Keep overlapping requests and decoded neighbors; at most four neighbors
  // plus the selected image. A promoted selected request must not be cancelled.
  useEffect(() => {
    const selected = preloadsRef.current.get(xlUrl)
    if (selected) selected.image.fetchPriority = 'high'
  }, [xlUrl])

  useEffect(() => {
    const preloads = preloadsRef.current
    if (!visible || settled?.id == null || settled.offset !== offset || asset === undefined) return
    let cancelled = false
    const controller = new AbortController()
    const deltas = [direction.current, 2 * direction.current, -direction.current, -2 * direction.current]
    const refresh = () => {
      if (cancelled) return
      const wanted = new Set([xlUrl])
      for (const delta of deltas) {
        const neighborOffset = offset + delta
        if (neighborOffset < 0 || neighborOffset >= totalItems) continue
        const neighbor = engine.getPage(Math.floor(neighborOffset / PAGE_SIZE))?.[neighborOffset % PAGE_SIZE]
        if (!neighbor?.thumb.xl || neighbor.type !== 'photo') continue
        const url = thumbUrl(neighbor.id, neighbor.cacheKey, 'xl', space)
        wanted.add(url)
      }
      for (const [url, preload] of preloads) {
        if (!wanted.has(url)) {
          preload.image.onload = null
          preload.image.onerror = null
          preload.image.src = ''
          preloads.delete(url)
        }
      }
      for (const url of wanted) {
        if (url === xlUrl) continue
        const existing = preloads.get(url)
        if (existing) {
          existing.image.fetchPriority = 'low'
          continue
        }
        const image = new Image()
        image.fetchPriority = 'low'
        const preload = { image, ready: false }
        image.onload = () => {
          const markReady = () => {
            if (preloads.get(url) === preload) preload.ready = true
          }
          if (image.decode) void image.decode().then(markReady).catch(() => {})
          else markReady()
        }
        image.onerror = () => { if (preloads.get(url) === preload) preloads.delete(url) }
        preloads.set(url, preload)
        image.src = url
      }
    }
    refresh()
    // One directional metadata page, only within two photos of its edge.
    const ahead = offset + direction.current * 2
    if (ahead >= 0 && ahead < totalItems && Math.floor(ahead / PAGE_SIZE) !== Math.floor(offset / PAGE_SIZE)) {
      const nextPage = Math.floor(ahead / PAGE_SIZE)
      if (!engine.getPage(nextPage)) void engine.ensurePage(nextPage, controller.signal, false).then(refresh).catch(() => {})
    }
    return () => { cancelled = true; controller.abort() }
  }, [settled, offset, asset, engine, totalItems, space, xlUrl, visible])

  useEffect(() => {
    const preloads = preloadsRef.current
    return () => {
      for (const { image } of preloads.values()) {
        image.onload = null
        image.onerror = null
        image.src = ''
      }
      preloads.clear()
    }
  }, [visible])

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

  // Initial/isolated selections start immediately; decoded neighbors bypass
  // repeat-key settling because their bytes and decode have already completed.
  const xlSettled = visible && display !== null && (!deferXl || prefetched)

  const nextPhotoReady = smLoadedId === displayId || (xlSettled && xlStatus === 'ok')
  useEffect(() => {
    if (isMediaItem) {
      loadedPhoto.current = null
      setPreviousPhoto(null)
      return
    }
    if (!previousPhoto || (!nextPhotoReady && !(xlStatus === 'error' && !smOk))) return
    const timer = window.setTimeout(() => setPreviousPhoto(null), 180)
    return () => window.clearTimeout(timer)
  }, [previousPhoto, nextPhotoReady, isMediaItem, xlStatus, smOk])

  const mediaFailed = isMediaItem
    ? videoErroredId === displayId
    : xlStatus === 'error' && !smOk

  useEffect(() => {
    if (mediaFailed) { setPlaying(false); setPlaybackError(true) }
  }, [mediaFailed])

  useEffect(() => {
    if (!visible || !playing || isMediaItem || asset === undefined || !nextPhotoReady || playbackError) return
    const timer = window.setTimeout(advance, intervalSeconds * 1000)
    return () => window.clearTimeout(timer)
  }, [playing, isMediaItem, asset, nextPhotoReady, playbackError, intervalSeconds, advance, offset, visible])

  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    if (!visible) video.pause()
    else if (playing) {
      if (video.ended) video.currentTime = 0
      void video.play()?.catch(() => { setPlaying(false); setPlaybackError(true) })
    } else if (playbackStarted.current) video.pause()
  }, [playing, displayId, retryVersion, visible])

  const rememberXl = (image: HTMLImageElement) => {
    loadedPhoto.current = image.src
    const preloads = preloadsRef.current
    if (!preloads.has(xlUrl)) preloads.set(xlUrl, { image, ready: true })
    else preloads.get(xlUrl)!.ready = true
    // Include recently displayed images in the same five-image budget.
    if (preloads.size > 5) {
      const oldest = preloads.keys().next().value!
      const stale = preloads.get(oldest)!
      stale.image.onload = null
      stale.image.onerror = null
      stale.image.src = ''
      preloads.delete(oldest)
    }
    setXlState({ id: display!.id, status: 'ok' })
  }

  const retry = () => {
    setPlaybackError(false)
    setSmErroredId(null)
    setVideoErroredId(null)
    setXlState({ id: -1, status: 'loading' })
    setRetryVersion(value => value + 1)
    requestSelected(Math.floor(offsetRef.current / PAGE_SIZE), true)
  }

  return (
    <dialog ref={dialogRef} tabIndex={-1} className="lightbox" aria-modal="true" aria-label="照片查看" onCancel={event => { event.preventDefault(); onClose() }} onMouseMove={pokeChrome} onPointerDown={pokeChrome}>
      {display !== null && (
        <div className="lightbox-stage">
          {isMediaItem ? (
            <video
              key={`${display.id}-${retryVersion}`}
              ref={videoRef}
              className={`lightbox-video${videoErroredId === display.id ? ' is-broken' : ''}`}
              src={videoUrl(display.id, space)}
              autoPlay={visible}
              controls
              muted
              loop={false}
              onPause={() => { if (!videoRef.current?.ended) setPlaying(false) }}
              onEnded={() => { if (playing) advance() }}
              playsInline
              aria-label={display.filename}
              onError={() => setVideoErroredId(display.id)}
            />
          ) : (
            <>
              {smOk && (
                <img
                  key={`sm-${display.id}-${retryVersion}`}
                  className="lightbox-img-sm"
                  hidden={xlSettled && xlStatus === 'ok'}
                  src={thumbUrl(display.id, display.cacheKey, previewTier, space)}
                  fetchPriority="high"
                  alt={display.filename}
                  ref={(el) => {
                    if (el?.complete && el.naturalWidth > 0 && smLoadedId !== display.id) {
                      setSmLoadedId(display.id)
                      loadedPhoto.current = el.src
                    }
                  }}
                  onLoad={(event) => {
                    setSmLoadedId(display.id)
                    if (xlStatus !== 'ok') loadedPhoto.current = event.currentTarget.src
                  }}
                  onError={() => setSmErroredId(display.id)}
                />
              )}
              {xlSettled && (
                <img
                  key={`xl-${display.id}-${retryVersion}`}
                  className="lightbox-img-xl"
                  src={xlUrl}
                  fetchPriority="high"
                  alt={display.filename}
                  hidden={xlStatus !== 'ok'}
                  ref={(el) => {
                    // Cached xl images can be complete before the load event —
                    // cover the swap the moment the element is there.
                    if (el !== null && el.complete && el.naturalWidth > 0 && xlStatus !== 'ok') {
                      rememberXl(el)
                    }
                  }}
                  onLoad={(event) => {
                    rememberXl(event.currentTarget)
                  }}
                  onError={() => {
                    preloadsRef.current.delete(xlUrl)
                    setXlState({ id: display.id, status: 'error' })
                  }}
                />
              )}
              {previousPhoto !== null && (
                <img
                  className={`lightbox-previous${nextPhotoReady ? ' is-fading' : ''}`}
                  src={previousPhoto}
                  alt=""
                  aria-hidden="true"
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
      <div className={`lightbox-playback${chromeVisible || playbackError ? '' : ' is-hidden'}`} role="group" aria-label="幻灯片播放">
        <button type="button" onClick={togglePlayback} disabled={playbackError || totalItems === 0} aria-label={playing ? '暂停幻灯片' : '播放幻灯片'}>
          {playing ? '暂停' : '播放'}
        </button>
        <select aria-label="每张照片停留时间" value={intervalSeconds} onChange={event => setIntervalSeconds(Number(event.target.value))}>
          {[3, 5, 10].map(seconds => <option key={seconds} value={seconds}>{seconds} 秒</option>)}
        </select>
        <label><input type="checkbox" checked={repeat} onChange={event => setRepeat(event.target.checked)} />循环</label>
        {playbackError && <>
          <span role="status">加载失败，播放已暂停</span>
          <button type="button" onClick={retry}>重试</button>
          <button type="button" onClick={() => { setPlaybackError(false); advance() }}>跳过</button>
        </>}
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
    </dialog>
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
