import { useLayoutEffect, useReducer } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import { firstVisibleOffset, saveOffsetSoon } from '../../app/remember'
import { appStore } from '../../app/store'
import type { SparseListEngine } from './engine'
import { GAP } from './layout'

export function colsForWidth(width: number, cell: number): number {
  return Math.max(1, Math.floor(width / (cell + GAP)))
}

/**
 * Density is a TARGET, not a fixed cell size: the last column is widened so
 * the grid ends flush with the pane instead of leaving a dead gutter on the
 * right. The target still decides how many columns fit, so the browsing
 * density stays predictable while the frame itself always looks resolved.
 */
export function fittedCell(width: number, target: number): number {
  const cols = colsForWidth(width, target)
  return Math.max(1, Math.floor((width + GAP) / cols) - GAP)
}

export function metricsForWidth(width: number, target: number): { cols: number; cell: number } {
  return { cols: colsForWidth(width, target), cell: fittedCell(width, target) }
}

/** Shared scroll observation and two-phase density anchoring for both grids. */
export function useGridViewport(
  engine: SparseListEngine,
  scrollEl: () => HTMLElement | null,
  density: number,
  viewport: { width: number; height: number },
  setViewport: Dispatch<SetStateAction<{ width: number; height: number }>>,
  setScrollTop: Dispatch<SetStateAction<number>>,
  view: 'timeline' | 'folder',
): void {
  // Synchronous store invalidation precedes filter effects, including batched
  // re-login/filter changes. Each grid owns its session-local query history.
  useLayoutEffect(() => {
    let previous = appStore.getState()
    engine.setRecentResultsEnabled(previous.authenticated && !previous.reloginOpen)
    return appStore.subscribe(() => {
      const next = appStore.getState()
      if (next.accountName !== previous.accountName || next.sessionEpoch !== previous.sessionEpoch) {
        engine.clearRecentResults()
      }
      engine.setRecentResultsEnabled(next.authenticated && !next.reloginOpen)
      previous = next
    })
  }, [engine])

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
          if (first !== null) saveOffsetSoon(view, first)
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
  }, [engine, scrollEl, view, setScrollTop, setViewport])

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
    const metrics = metricsForWidth(viewport.width, density)
    engine.setMetrics(metrics.cols, metrics.cell)
    bumpMetrics()
  }, [engine, density, viewport.width, scrollEl])

  useLayoutEffect(() => {
    const el = scrollEl()
    if (el === null || viewport.width <= 0) return
    void metricsTick // re-run after the phase-1 re-render commits the new height
    el.scrollTop = engine.getScrollTop()
    engine.onScroll(el.scrollTop, el.clientHeight)
    setScrollTop(engine.getScrollTop())
  }, [engine, metricsTick, viewport.width, scrollEl, setScrollTop])

}
