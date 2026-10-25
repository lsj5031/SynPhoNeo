import { useGridViewport } from '../timeline/useGridViewport'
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
import { consumeRestoreOffset, peekRestoreOffset, offsetToY } from '../../app/remember'
import { clearFailureRecovery, isBusyError, isSessionError, showFailureToast } from '../states/requestStates'
import { Lightbox } from '../lightbox/Lightbox'
import type { EngineHooks } from '../timeline/engine'
import { SparseListEngine } from '../timeline/engine'
import { GAP, HEADER, PAGE_SIZE } from '../timeline/layout'
import { CellView } from '../timeline/TimelineGrid'
import { metricsForWidth } from '../timeline/useGridViewport'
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
      fetchBuckets: (signal) => getCount(filterRef.current, signal).then(({ total }) => [{ year: 0, month: 0, count: total }]),
      fetchItems: (offset, limit, signal) =>
        getItems(filterRef.current, offset, limit, signal).then((page) => page.items),
      onSuccess: () => clearFailureRecovery('folder-grid'),
      // Same failure lanes as the timeline grid (§7.7).
      shouldAutoRetry: (err) => !isBusyError(err) && !isSessionError(err),
      onError: (err) => {
        if (isBusyError(err) || isSessionError(err)) return
        showFailureToast(() => holder.engine?.refillViewport(), 'folder-grid')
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
      const metrics = metricsForWidth(el.clientWidth, appStore.getState().density)
      engine.setMetrics(metrics.cols, metrics.cell)
      engine.onScroll(el.scrollTop, el.clientHeight)
    }
    engine.setActive(appStore.getState().view === 'folder')
    if (filterRef.current !== null) engine.open(filterRef.current, peekRestoreOffset('folder') ?? 0)
    const unsubscribe = engine.subscribe(() => storeTick())
    return () => {
      unsubscribe()
      engine.close()
    }
  }, [engine, scrollEl])

  useGridViewport(engine, scrollEl, density, viewport, setViewport, setScrollTop, 'folder')

  // Folder switch or 含下级 toggle: abort + reuse fresh history or re-pull + scroll top.
  const firstFilterRun = useRef(true)
  useEffect(() => {
    filterRef.current = filter
    if (filter === null) return
    if (firstFilterRun.current) {
      firstFilterRun.current = false
      return
    }
    if (!engine.setFilter(filter)) return
    setOpenOffset(null)
    const el = scrollEl()
    if (el !== null) el.scrollTop = 0
    setScrollTop(0)
  }, [engine, filter, scrollEl])

  // Safety re-measure when the folder pane becomes visible again after a
  // view round-trip (the ResizeObserver already covers it in modern browsers;
  // this guarantees the metrics + anchor restore run on switch-back).
  useEffect(() => {
    engine.setActive(view === 'folder')
    if (view !== 'folder') return
    const el = scrollEl()
    if (el !== null) setViewport({ width: el.clientWidth, height: el.clientHeight })
  }, [view, scrollEl, engine])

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
                      offset={cell.offset}
                      row={cell.row}
                      col={cell.col}
                      cellSize={layout.cell}
                      gap={layout.gap}
                      header={layout.header}
                      prefetchBand={layout.top[bucketIndex] + layout.header + cell.row * (layout.cell + layout.gap) + layout.cell <= scrollTop || layout.top[bucketIndex] + layout.header + cell.row * (layout.cell + layout.gap) >= scrollTop + viewport.height}
                      sessionEpoch={sessionEpoch}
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
