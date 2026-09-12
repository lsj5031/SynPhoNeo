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
import { getCount, getItems } from '../../api/client'
import type { Asset, Filter, Space } from '../../api/types'
import { appActions, appStore, useAppStore } from '../../app/store'
import { consumeRestoreOffset, firstVisibleOffset, offsetToY, saveOffsetSoon } from '../../app/remember'
import { isBusyError, isSessionError, showFailureToast } from '../states/requestStates'
import { Lightbox } from '../lightbox/Lightbox'
import type { EngineHooks } from '../timeline/engine'
import { SparseListEngine } from '../timeline/engine'
import { GAP, HEADER, PAGE_SIZE } from '../timeline/layout'
import { CellView, colsForWidth } from '../timeline/TimelineGrid'
import { visibleWindow } from '../timeline/visibleWindow'
import './folderView.css'

/** Viewport ±1 screen renders and prefetches (PRD §6.1 — DOM ≤ 3 screens). */
const PREFETCH_SCREENS = 1

/**
 * Folder grid (PRD §5.4/§7.1, VAL-FOLDER-006..015): the selected folder's
 * items through the SAME sparse engine as the timeline, fed with ONE
 * pseudo-bucket {year: 0, month: 0} built from POST /api/count — a single
 * section with NO month headers (architecture §5.2). The engine's fetchItems
 * goes to POST /api/items with {folderId, includeSub}: the gateway routes
 * includeSub=false to the direct-only scalar-folder list and true to the
 * recursive folder_filter (probe #8 — the 「含下级」 toggle). The right time
 * axis is deliberately absent here (VAL-FOLDER-013); the lightbox opens from
 * this grid like the timeline's (VAL-FOLDER-012). The scroll container is
 * this component's parent (the folder-grid pane) — same contract as the
 * timeline grid.
 */

/** The folder view's filter: tree selection + 含下级 ONLY — timeline
 * conditions never ride along (VAL-FOLDER-014 no cross-contamination). */
function buildFolderFilter(folderId: number, includeSub: boolean, space: Space): Filter {
  return {
    space,
    folderId,
    includeSub,
    albumIds: [],
    personIds: [],
    cameraIds: [],
    lensIds: [],
    tagIds: [],
    ratings: [],
  }
}

function defaultCreateEngine(filterRef: RefObject<Filter>): SparseListEngine {
  const holder: { engine: SparseListEngine | null } = { engine: null }
  const engine = new SparseListEngine(
    {
      // ONE pseudo-bucket: the count call IS the bucket source (VAL-FOLDER-007
      // — the displayed count equals POST /api/count with folderId).
      fetchBuckets: () => getCount(filterRef.current).then(({ total }) => [{ year: 0, month: 0, count: total }]),
      fetchItems: (offset, limit, signal) =>
        getItems(filterRef.current, offset, limit, signal).then((page) => page.items),
      // Same failure lanes as the timeline grid (§7.7).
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

export interface FolderGridProps {
  /** Test seam: build the engine (defaults to the gateway-backed instance). */
  createEngine?: (filterRef: RefObject<Filter>) => SparseListEngine
}

export function FolderGrid({ createEngine }: FolderGridProps) {
  const folderId = useAppStore((state) => state.folderViewId)
  const folderViewName = useAppStore((state) => state.folderViewName)
  const includeSub = useAppStore((state) => state.folderIncludeSub)
  const space = useAppStore((state) => state.space)
  const density = useAppStore((state) => state.density)
  const view = useAppStore((state) => state.view)
  const sessionEpoch = useAppStore((state) => state.sessionEpoch)

  const filter = useMemo(
    () => (folderId === null ? null : buildFolderFilter(folderId, includeSub, space)),
    [folderId, includeSub, space],
  )
  const filterRef = useRef<Filter | null>(filter)
  filterRef.current = filter

  const [, storeTick] = useReducer((tick: number) => tick + 1, 0)
  const [scrollTop, setScrollTop] = useState(0)
  const [viewport, setViewport] = useState({ width: 0, height: 0 })

  const build = createEngine ?? defaultCreateEngine
  const engineRef = useRef<SparseListEngine | null>(null)
  if (engineRef.current === null) engineRef.current = build(filterRef as RefObject<Filter>)
  const engine = engineRef.current

  // The scroll container is the folder-grid pane — the PARENT of this
  // component's root node (same contract as the timeline grid).
  const rootRef = useRef<HTMLDivElement | null>(null)
  const scrollEl = useCallback((): HTMLElement | null => rootRef.current?.parentElement ?? null, [])

  // Broken-thumbnail marks keyed to the exact asset object (VAL-TL-017 reuse).
  const erroredAssets = useRef(new Map<number, Asset>())
  const [, brokenTick] = useReducer((tick: number) => tick + 1, 0)

  const epochRef = useRef(sessionEpoch)
  useEffect(() => {
    if (epochRef.current === sessionEpoch) return
    epochRef.current = sessionEpoch
    erroredAssets.current.clear()
    brokenTick()
  }, [sessionEpoch])

  const [openOffset, setOpenOffset] = useState<number | null>(null)

  // Mount: measure, open (pulls the count pseudo-bucket), subscribe.
  useLayoutEffect(() => {
    const el = scrollEl()
    if (el !== null) {
      engine.setMetrics(colsForWidth(el.clientWidth, appStore.getState().density), appStore.getState().density)
      engine.onScroll(el.scrollTop, el.clientHeight)
    }
    if (filterRef.current !== null) engine.open(filterRef.current)
    const unsubscribe = engine.subscribe(() => storeTick())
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
        // Remember-state (VAL-EX-002): persist the folder grid's
        // first-visible offset, debounced.
        const committed = engine.getLayout()
        if (committed !== null) {
          const first = firstVisibleOffset(committed, el.scrollTop, el.clientHeight)
          if (first !== null) saveOffsetSoon('folder', first)
        }
      })
    }
    el.addEventListener('scroll', onScroll, { passive: true })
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

  // Density / width change — two-phase anchor preservation (§6.2 last line),
  // identical to the timeline grid.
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

  // Folder switch or 含下级 toggle: abort + clear + re-pull + scroll to top.
  const firstFilterRun = useRef(true)
  useEffect(() => {
    filterRef.current = filter
    if (filter === null) return
    if (firstFilterRun.current) {
      firstFilterRun.current = false
      return
    }
    engine.setFilter(filter)
    setOpenOffset(null)
    const el = scrollEl()
    if (el !== null) el.scrollTop = 0
    setScrollTop(0)
  }, [engine, filter, scrollEl])

  // Safety re-measure when the folder pane becomes visible again after a
  // view round-trip (the ResizeObserver already covers it in modern browsers;
  // this guarantees the metrics + anchor restore run on switch-back).
  useEffect(() => {
    if (view !== 'folder') return
    const el = scrollEl()
    if (el !== null) setViewport({ width: el.clientWidth, height: el.clientHeight })
  }, [view, scrollEl])

  const handleBroken = useCallback((asset: Asset) => {
    const mark = erroredAssets.current.get(asset.id)
    if (mark === asset) return
    erroredAssets.current.set(asset.id, asset)
    brokenTick()
  }, [])

  const handleOpen = useCallback((asset: Asset, offset: number) => {
    setOpenOffset(offset)
  }, [])
  const closeLightbox = useCallback(() => setOpenOffset(null), [])

  const layout = engine.getLayout()
  const sections = useMemo(
    () => (layout === null ? [] : visibleWindow(layout, scrollTop, viewport.height, PREFETCH_SCREENS)),
    [layout, scrollTop, viewport.height],
  )

  // Position restore (VAL-EX-002): once per session after the first layout
  // commits (two-phase — same contract as the timeline grid). Placed before
  // the filter-null early return: hooks must run unconditionally.
  const restoredRef = useRef(false)
  const committedHeight = layout?.totalHeight ?? 0
  useEffect(() => {
    if (restoredRef.current || layout === null) return
    restoredRef.current = true
    const offset = consumeRestoreOffset('folder')
    if (offset === null || offset <= 0) return
    const el = scrollEl()
    if (el === null || el.clientHeight <= 0) return
    const y = Math.min(offsetToY(layout, offset), Math.max(0, layout.totalHeight - el.clientHeight))
    el.scrollTop = y
    engine.onScroll(el.scrollTop, el.clientHeight)
    setScrollTop(el.scrollTop)
  }, [engine, scrollEl, layout, committedHeight])

  if (filter === null) return null

  // Empty folder (VAL-FOLDER-010): centered copy, no placeholders, no cells.
  const empty = layout !== null && layout.totalItems === 0

  return (
    <>
      <header className="folder-toolbar">
        <span className="folder-toolbar-name">{folderViewName ?? ''}</span>
        {layout !== null && <span className="folder-toolbar-count">约 {layout.totalItems} 项</span>}
        <label className="folder-sub-toggle">
          <input
            type="checkbox"
            checked={includeSub}
            onChange={(event) => appActions.setFolderIncludeSub(event.target.checked)}
          />
          含下级
        </label>
      </header>
      {layout === null ? (
        <div ref={rootRef} className="timeline-content" style={{ height: 0 }} />
      ) : empty ? (
        <>
          <div ref={rootRef} className="timeline-content" style={{ height: 0 }} />
          <div className="grid-empty" role="status">
            <p>这个文件夹没有照片</p>
          </div>
        </>
      ) : (
        <div ref={rootRef} className="timeline-content" style={{ height: layout.totalHeight }}>
          {sections.map(({ bucketIndex, cells }) => {
            const bucket = layout.buckets[bucketIndex]
            // The pseudo-bucket (0/0) renders NO month header (monthHeader).
            return (
              <section
                key={bucketIndex}
                className="month-section"
                style={{ top: layout.top[bucketIndex], height: layout.height[bucketIndex] }}
                data-year={bucket.year}
                data-month={bucket.month}
                data-count={bucket.count}
              >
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
      )}
      {openOffset !== null && <Lightbox engine={engine} initialOffset={openOffset} onClose={closeLightbox} />}
    </>
  )
}