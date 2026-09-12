import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type RefObject,
} from 'react'
import { getBuckets, getItems, thumbUrl } from '../../api/client'
import type { Asset, Filter, Space } from '../../api/types'
import { appActions, appStore, useAppStore } from '../../app/store'
import { consumeRestoreOffset, firstVisibleOffset, offsetToY, saveOffsetSoon } from '../../app/remember'
import { dismissFilterPopover } from '../filters/ChipBar'
import { hasAnyCondition } from '../filters/conditions'
import { BrokenIcon } from '../../ui/BrokenIcon'
import { isBusyError, isSessionError, showFailureToast } from '../states/requestStates'
import { AxisBar } from '../axis/AxisBar'
import { Lightbox } from '../lightbox/Lightbox'
import type { EngineHooks } from './engine'
import { SparseListEngine } from './engine'
import { GAP, HEADER, PAGE_SIZE } from './layout'
import { formatMonthHeader } from './monthHeader'
import { visibleWindow } from './visibleWindow'
import './timelineGrid.css'

/** Viewport ±1 screen renders and prefetches (PRD §6.1 — DOM ≤ 3 screens). */
const PREFETCH_SCREENS = 1

/**
 * Timeline grid (PRD §5.2/§6.1/§7.5): mounts the sparse-list engine, renders
 * placeholder squares the instant buckets arrive and swaps in thumbnails as
 * pages land. The scroll container is the app shell's `.grid-area` (single
 * scroll listener + rAF batching; no per-cell observers, §6.1).
 *
 * The engine's page size is the network constant PAGE_SIZE (200); cell lookups
 * key the engine's page cache with the same global page indexes.
 */

/**
 * Full filter from the committed store state (PRD §5.5): conditions AND
 * across dimensions, OR within a dimension; keyword rides along and wins
 * exclusively (D3). Same object for buckets/items/count — the count always
 * tracks the active filter (VAL-FLT-023).
 */
function buildFilter(state: {
  space: Space
  keyword: string
  albumIds: number[]
  personIds: number[]
  cameraIds: number[]
  lensIds: number[]
  tagIds: number[]
  ratings: number[]
  dateFrom: number | null
  dateTo: number | null
  folderId: number | null
}): Filter {
  const filter: Filter = {
    space: state.space,
    albumIds: state.albumIds,
    personIds: state.personIds,
    cameraIds: state.cameraIds,
    lensIds: state.lensIds,
    tagIds: state.tagIds,
    ratings: state.ratings,
    ...(state.dateFrom !== null ? { from: state.dateFrom } : {}),
    ...(state.dateTo !== null ? { to: state.dateTo } : {}),
    ...(state.folderId !== null ? { folderId: state.folderId } : {}),
    ...(state.keyword.trim() !== '' ? { q: state.keyword.trim() } : {}),
  }
  return filter
}

/** cols = floor(可用宽 / (格边 + gap)) (PRD §6.1); never below 1. */
export function colsForWidth(width: number, cell: number): number {
  return Math.max(1, Math.floor(width / (cell + GAP)))
}

/** Thumbnail tier (PRD §6.1): cell ≤ 200 → sm, else m. Never xl/original. */
export function tierForCell(cell: number): 'sm' | 'm' {
  return cell <= 200 ? 'sm' : 'm'
}

function defaultCreateEngine(filterRef: RefObject<Filter>): SparseListEngine {
  // The engine instance is needed inside its own hooks (the failure toast's
  // 重试 refills the viewport) — captured through a stable holder.
  const holder: { engine: SparseListEngine | null } = { engine: null }
  const engine = new SparseListEngine(
    {
      fetchBuckets: (signal) => getBuckets(filterRef.current, signal),
      fetchItems: (offset, limit, signal) =>
        getItems(filterRef.current, offset, limit, signal).then((page) => page.items),
      // PRD §7.7 failure lanes (features/states): 503 (NAS busy) and 401
      // (re-login flow) never toast; everything else gets the engine's one
      // automatic retry and then the 「加载失败 · 重试」 toast. 重试 re-pulls
      // buckets + refetches the missing viewport pages; loaded content stays.
      shouldAutoRetry: (err) => !isBusyError(err) && !isSessionError(err),
      onError: (err) => {
        if (isBusyError(err) || isSessionError(err)) return
        showFailureToast(() => holder.engine?.refillViewport())
      },
    } satisfies EngineHooks,
    { gap: GAP, header: HEADER },
  )
  holder.engine = engine
  return engine
}

export interface TimelineGridProps {
  /**
   * Extra hook fired when a cell is opened (the built-in lightbox opens
   * regardless; broken cells keep clicking — VAL-TL-017).
   */
  onOpenAsset?: (asset: Asset, offset: number) => void
  /** Test seam: build the engine (defaults to the gateway-backed instance). */
  createEngine?: (filterRef: RefObject<Filter>) => SparseListEngine
}

export function TimelineGrid({ onOpenAsset, createEngine }: TimelineGridProps) {
  const density = useAppStore((state) => state.density)
  // The active space rides every buckets/items/count request (VAL-EX-005):
  // a space switch rebuilds the filter below, which re-pulls the result set
  // through the existing filter-change path (abort + clear + scroll to top).
  const space = useAppStore((state) => state.space)
  const keyword = useAppStore((state) => state.keyword)
  const albumIds = useAppStore((state) => state.albumIds)
  const personIds = useAppStore((state) => state.personIds)
  const cameraIds = useAppStore((state) => state.cameraIds)
  const lensIds = useAppStore((state) => state.lensIds)
  const tagIds = useAppStore((state) => state.tagIds)
  const ratings = useAppStore((state) => state.ratings)
  const dateFrom = useAppStore((state) => state.dateFrom)
  const dateTo = useAppStore((state) => state.dateTo)
  const folderId = useAppStore((state) => state.folderId)
  // Empty-state honesty (§7.3): a condition-free empty result means the SPACE
  // itself has no photos — offering 清空筛选 there is a dead button.
  const hasConditions = useAppStore((state) => hasAnyCondition(state) || state.keyword !== '')
  const filter = useMemo(
    () =>
      buildFilter({ space, keyword, albumIds, personIds, cameraIds, lensIds, tagIds, ratings, dateFrom, dateTo, folderId }),
    [space, keyword, albumIds, personIds, cameraIds, lensIds, tagIds, ratings, dateFrom, dateTo, folderId],
  )

  const filterRef = useRef<Filter>(filter)
  const [, storeTick] = useReducer((tick: number) => tick + 1, 0)
  const [scrollTop, setScrollTop] = useState(0)
  const [viewport, setViewport] = useState({ width: 0, height: 0 })

  const build = createEngine ?? defaultCreateEngine
  // Lazy init once — the engine identity is stable for the lifetime of the
  // mount even when the factory prop is re-created per render.
  const engineRef = useRef<SparseListEngine | null>(null)
  if (engineRef.current === null) engineRef.current = build(filterRef)
  const engine = engineRef.current

  /**
   * The scroll container is the app shell's `.grid-area` — the PARENT of this
   * component's root node. Resolving it via the committed DOM node (instead of
   * a cross-component ref) guarantees the element exists in every effect: the
   * shell's own ref can still be null while the login→shell flip commits
   * (React 19 StrictMode ref timing), which silently disabled the scroll
   * listener and ResizeObserver when the app boots straight into the shell.
   */
  const rootRef = useRef<HTMLDivElement | null>(null)
  const scrollEl = useCallback((): HTMLElement | null => rootRef.current?.parentElement ?? null, [])

  // Broken-thumbnail marks, keyed to the EXACT asset object that failed
  // (VAL-TL-017). A page refetch delivers new asset objects, so a transient
  // failure — the gateway 404s thumbs DSM still regenerates (D27/D28) —
  // retries exactly once per refetch instead of breaking the cell forever.
  const erroredAssets = useRef(new Map<number, Asset>())
  const [, brokenTick] = useReducer((tick: number) => tick + 1, 0)

  // Session re-login (PRD §5.1): a successful inline-dialog re-login bumps
  // the epoch — clear the session-failure broken marks so those cells mount
  // fresh <img> elements and retry exactly once (VAL-AUTH-013: the 401 was
  // never cached, no broken-image loop). The re-issued DATA requests need no
  // help here: the api client parks them on the relogin gate transparently.
  const sessionEpoch = useAppStore((state) => state.sessionEpoch)
  const epochRef = useRef(sessionEpoch)
  useEffect(() => {
    if (epochRef.current === sessionEpoch) return
    epochRef.current = sessionEpoch
    erroredAssets.current.clear()
    brokenTick()
  }, [sessionEpoch])

  // Lightbox open state: the GLOBAL offset of the clicked cell (the sparse
  // engine's takentime-desc order — navigation crosses month sections and
  // continues into freshly fetched pages, PRD §5.6).
  const [openOffset, setOpenOffset] = useState<number | null>(null)

  // Layout measurement happens before the first engine.pull (open below), so
  // the initial layout already uses real columns.
  useLayoutEffect(() => {
    const el = scrollEl()
    if (el !== null) {
      engine.setMetrics(colsForWidth(el.clientWidth, appStore.getState().density), appStore.getState().density)
      engine.onScroll(el.scrollTop, el.clientHeight)
    }
    engine.open(filterRef.current)
    const unsubscribe = engine.subscribe(() => {
      storeTick()
      syncTotalCount(engine)
    })
    return () => {
      unsubscribe()
      engine.close()
    }
  }, [engine, scrollEl])

  // THE single scroll listener (§6.1): rAF-coalesced into one update per frame.
  useLayoutEffect(() => {
    const el = scrollEl()
    if (el === null) return
    let frame: number | null = null
    const onScroll = () => {
      if (frame !== null) return
      frame = requestAnimationFrame(() => {
        frame = null
        setScrollTop(el.scrollTop)
        engine.onScroll(el.scrollTop, el.clientHeight)
        // Remember-state (VAL-EX-001): persist the first-visible global
        // offset, debounced — reload re-anchors here (restore below).
        const committed = engine.getLayout()
        if (committed !== null) {
          const first = firstVisibleOffset(committed, el.scrollTop, el.clientHeight)
          if (first !== null) saveOffsetSoon('timeline', first)
        }
      })
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    // One container-level observer (not per-cell) feeds width/height changes.
    const observer =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(() => {
            setViewport({ width: el.clientWidth, height: el.clientHeight })
          })
    observer?.observe(el)
    setViewport({ width: el.clientWidth, height: el.clientHeight })
    return () => {
      el.removeEventListener('scroll', onScroll)
      if (frame !== null) cancelAnimationFrame(frame)
      observer?.disconnect()
    }
  }, [engine, scrollEl])

  // Density / width change (§6.2 last line) runs in two phases so the browser
  // never clamps the anchored scroll position:
  //   1. recompute the layout, then re-render — this commit carries the NEW
  //      total height (the spacer below), and
  //   2. move the container. Assigning scrollTop while the container still has
  //      the old content height would clamp it (max = oldHeight − viewport)
  //      and silently drop the anchor whenever the density grows the layout.
  const [metricsTick, bumpMetrics] = useReducer((tick: number) => tick + 1, 0)
  useLayoutEffect(() => {
    const el = scrollEl()
    if (el === null || viewport.width <= 0) return
    engine.setMetrics(colsForWidth(viewport.width, density), density)
    bumpMetrics()
  }, [engine, density, viewport.width, scrollEl])

  useLayoutEffect(() => {
    const el = scrollEl()
    if (el === null || viewport.width <= 0) return
    void metricsTick // re-run after the phase-1 re-render commits the new height
    el.scrollTop = engine.getScrollTop()
    engine.onScroll(el.scrollTop, el.clientHeight)
    setScrollTop(engine.getScrollTop())
  }, [engine, metricsTick, viewport.width, scrollEl])

  // Safety re-measure when the timeline pane becomes visible again after a
  // view round-trip (the ResizeObserver already covers it in modern browsers;
  // this guarantees the metrics + anchor restore run on switch-back,
  // VAL-FOLDER-014 / VAL-CROSS-005).
  const view = useAppStore((state) => state.view)
  useEffect(() => {
    if (view !== 'timeline') return
    const el = scrollEl()
    if (el !== null) setViewport({ width: el.clientWidth, height: el.clientHeight })
  }, [view, scrollEl])

  // Filter change (§5.5): abort + clear cache + re-pull + scroll to top. The
  // first run is skipped — the mount effect's open(filter) already pulled.
  const firstFilterRun = useRef(true)
  useEffect(() => {
    filterRef.current = filter
    if (firstFilterRun.current) {
      firstFilterRun.current = false
      return
    }
    engine.setFilter(filter)
    setOpenOffset(null) // the lightbox never survives into a new result set (VAL-CROSS-014)
    const el = scrollEl()
    if (el !== null) el.scrollTop = 0
    setScrollTop(0)
  }, [engine, filter, scrollEl])

  const handleBroken = useCallback((asset: Asset) => {
    const mark = erroredAssets.current.get(asset.id)
    if (mark === asset) return // already marked for this exact object
    erroredAssets.current.set(asset.id, asset)
    brokenTick()
  }, [])

  // Cell open: the lightbox reads the asset by GLOBAL offset from the shared
  // engine cache — the grid's own order IS the lightbox navigation order.
  // Any open filter popover is dismissed first: the lightbox stacks on top
  // and must never share the layer with a popover (VAL-LB-022).
  const handleOpen = useCallback(
    (asset: Asset, offset: number) => {
      dismissFilterPopover()
      setOpenOffset(offset)
      onOpenAsset?.(asset, offset)
    },
    [onOpenAsset],
  )
  const closeLightbox = useCallback(() => setOpenOffset(null), [])

  // Axis drag lifecycle (PRD §5.3): while the pointer scrubs the axis the
  // engine holds every settle decision — ZERO list requests mid-drag; the
  // release schedules the landing fetch after the 100ms settle.
  const handleDragChange = useCallback(
    (dragging: boolean) => {
      if (dragging) engine.beginDrag()
      else engine.endDrag()
    },
    [engine],
  )

  const layout = engine.getLayout()
  const sections = useMemo(
    () => (layout === null ? [] : visibleWindow(layout, scrollTop, viewport.height, PREFETCH_SCREENS)),
    [layout, scrollTop, viewport.height],
  )

  // Empty result state (VAL-FLT-025): zero items under the active filter —
  // centered copy + a 清空筛选 link that resets to the full library.
  const emptyResult = layout !== null && layout.totalItems === 0

  // Position restore (VAL-EX-001): once per session, after the first layout
  // commits — the spacer above already carries the new total height, so
  // assigning scrollTop here never clamps the anchor (§6.2 two-phase
  // pattern; see the 2026-09-08 timeline-grid-core note). Later bucket
  // refreshes must not re-scroll (single-use consume).
  const restoredRef = useRef(false)
  const committedHeight = layout?.totalHeight ?? 0
  useEffect(() => {
    if (restoredRef.current || layout === null) return
    restoredRef.current = true
    const offset = consumeRestoreOffset('timeline')
    if (offset === null || offset <= 0) return
    const el = scrollEl()
    if (el === null || el.clientHeight <= 0) return
    const y = Math.min(offsetToY(layout, offset), Math.max(0, layout.totalHeight - el.clientHeight))
    el.scrollTop = y
    engine.onScroll(el.scrollTop, el.clientHeight)
    setScrollTop(el.scrollTop)
  }, [engine, scrollEl, layout, committedHeight])

  if (layout === null) {
    return <div ref={rootRef} className="timeline-content" style={{ height: 0 }} />
  }

  if (emptyResult) {
    return (
      <>
        <div ref={rootRef} className="timeline-content" style={{ height: 0 }} />
        <div className="grid-empty" role="status">
          {hasConditions ? (
            <>
              <p>没有符合条件的照片</p>
              <button type="button" onClick={() => appActions.clearConditions()}>
                清空筛选
              </button>
            </>
          ) : (
            <p>这个空间没有照片</p>
          )}
        </div>
      </>
    )
  }

  return (
    <>
      <div ref={rootRef} className="timeline-content" style={{ height: layout.totalHeight }}>
        {sections.map(({ bucketIndex, cells }) => {
        const bucket = layout.buckets[bucketIndex]
        const header = formatMonthHeader(bucket.year, bucket.month, bucket.count)
        return (
          <section
            key={bucketIndex}
            className="month-section"
            style={{ top: layout.top[bucketIndex], height: layout.height[bucketIndex] }}
            data-year={bucket.year}
            data-month={bucket.month}
            data-count={bucket.count}
          >
            {header !== null && <header className="month-header">{header}</header>}
            {cells.map((cell) => {
              const asset = engine.getPage(cell.page)?.[cell.offset % PAGE_SIZE]
              return (
                <CellView
                  key={cell.offset}
                  cell={cell}
                  bucketIndex={bucketIndex}
                  layout={layout}
                  scrollTop={scrollTop}
                  viewportHeight={viewport.height}
                  asset={asset}
                  space={space}
                  broken={asset !== undefined && erroredAssets.current.get(asset.id) === asset}
                  onBroken={handleBroken}
                  onOpen={handleOpen}
                />
              )
            })}
          </section>
        )
      })}
      </div>
      <AxisBar
        layout={layout}
        height={viewport.height}
        scrollTop={scrollTop}
        scrollEl={scrollEl}
        onDragChange={handleDragChange}
      />
      {openOffset !== null && (
        <Lightbox engine={engine} initialOffset={openOffset} onClose={closeLightbox} />
      )}
    </>
  )
}
/** 「约 N 项」: the bucket sum IS the result-set total (exact, same filter). */
function syncTotalCount(engine: SparseListEngine): void {
  const total = engine.getTotalItems()
  if (appStore.getState().totalCount !== total) appActions.setTotalCount(total)
}

interface CellViewProps {
  bucketIndex: number
  layout: NonNullable<ReturnType<SparseListEngine['getLayout']>>
  scrollTop: number
  viewportHeight: number
  cell: { offset: number; row: number; col: number }
  asset: Asset | undefined
  /** NAS space the cell's thumb URL must resolve in (audit issue 3). */
  space: Space
  broken: boolean
  onBroken: (asset: Asset) => void
  onOpen?: (asset: Asset, offset: number) => void
}

/** Shared grid cell (timeline sections + the folder grid) — PRD §6.1/§7.5. */
export function CellView({ bucketIndex, layout, scrollTop, viewportHeight, cell, asset, space, broken, onBroken, onOpen }: CellViewProps) {
  const cellSize = layout.cell
  const step = layout.cell + layout.gap
  const style = {
    top: layout.header + cell.row * step,
    left: cell.col * step,
    width: cellSize,
    height: cellSize,
  }

  // Page not loaded yet → pure placeholder (§7.5 首屏占位, no skeleton).
  if (asset === undefined) {
    return <div className="grid-cell is-placeholder" style={style} data-offset={cell.offset} />
  }

  const tier = tierForCell(cellSize)
  const ready = asset.thumb[tier]
  // In-viewport cells load first; the ±1-screen prefetch band is low priority.
  const y = layout.top[bucketIndex] + layout.header + cell.row * step
  const prefetchBand = y < scrollTop || y >= scrollTop + viewportHeight

  return (
    <button
      type="button"
      className="grid-cell"
      style={style}
      data-asset-id={asset.id}
      data-asset-type={asset.type}
      onClick={onOpen !== undefined ? () => onOpen(asset, cell.offset) : undefined}
    >
      {broken ? (
        <span className="cell-broken">
          <BrokenIcon />
        </span>
      ) : ready ? (
        <img
          src={thumbUrl(asset.id, asset.cacheKey, tier, space)}
          alt={asset.filename}
          decoding="async"
          {...(prefetchBand ? { fetchPriority: 'low' as const } : {})}
          onError={() => onBroken(asset)}
        />
      ) : null}
      {asset.type === 'live' && <span className="cell-live-dot" aria-hidden="true" />}
      {asset.type === 'video' && asset.duration !== undefined && (
        <span className="cell-video-badge" aria-hidden="true">
          <span className="cell-video-play">▶</span>
          {formatDuration(asset.duration)}
        </span>
      )}
    </button>
  )
}

/** Duration badge copy (PRD §7.5): seconds → `0:10` / `1:02:03` over an hour. */
export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  const two = (n: number): string => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${two(m)}:${two(sec)}` : `${m}:${two(sec)}`
}
