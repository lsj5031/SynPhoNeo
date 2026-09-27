import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import type { Layout } from '../timeline/layout'
import {
  AXIS_PAD,
  applyCollision,
  applyTickCollision,
  bucketAtFraction,
  buildAxisModel,
  buildMonthTicks,
  currentYearAtScrollTop,
  densityWidth,
  formatYearMonth,
  fractionToScrollTop,
  labelTop,
  snapToYearFraction,
} from './axisModel'
import './axis.css'

/**
 * Right-side time axis (PRD §5.3/§7.4) — a "scrollbar that knows years".
 * Count-proportional mapping (D10) over whatever buckets the timeline
 * provides; drags/clicks write the grid container's scrollTop DIRECTLY so the
 * grid follows in real time on placeholders alone (zero requests until the
 * 100ms settle — the fetch suspension itself lives in the engine via
 * `onDragChange`).
 *
 * The component is deliberately engine-free: TimelineGrid owns the engine and
 * wires `onDragChange` to its begin/end-drag pair.
 */

export interface AxisBarProps {
  /** The timeline's precomputed layout — consumed verbatim (filtered or not). */
  layout: Layout
  /** Track height in px (the grid viewport height — the axis spans it). */
  height: number
  /** Grid viewport top — drives the current-year highlight (VAL-AXIS-013). */
  scrollTop: number
  /** Resolve the grid's scroll container to write scrollTop. */
  scrollEl: () => HTMLElement | null
  /** Drag lifecycle → the grid suspends page fetches while dragging (§5.3). */
  onDragChange?: (dragging: boolean) => void
}

/** Pointer position within the track: local y plus the fraction it maps to. */
interface PointerSpot {
  y: number
  fraction: number
}

export function AxisBar({ layout, height, scrollTop, scrollEl, onDragChange }: AxisBarProps) {
  const trackRef = useRef<HTMLDivElement | null>(null)
  const draggingRef = useRef(false)
  const [hovering, setHovering] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [spot, setSpot] = useState<PointerSpot | null>(null)

  const model = useMemo(() => buildAxisModel(layout), [layout])
  const years = useMemo(
    () => applyCollision(model.years, height).filter((y) => y.year > 0),
    [model, height],
  )
  // M3 enhancements (VAL-AXIS-015/016): month ticks + per-year density bars,
  // rendered ONLY while expanded — the collapsed rail is byte-identical to M1.
  const ticks = useMemo(() => applyTickCollision(buildMonthTicks(layout), height), [layout, height])
  const maxYearCount = useMemo(
    () => years.reduce((max, y) => Math.max(max, y.count), 0),
    [years],
  )
  const currentYear = currentYearAtScrollTop(layout, scrollTop)
  const maxScrollTop = Math.max(0, layout.totalHeight - height)
  const scrollFraction = maxScrollTop === 0 ? 0 : Math.min(1, Math.max(0, scrollTop / maxScrollTop))

  const fractionAt = useCallback(
    (clientY: number): PointerSpot | null => {
      const el = trackRef.current
      if (el === null || height <= 0) return null
      // jsdom reports zero rects — fall back to the height prop (the track
      // spans the grid viewport by construction).
      const rect = el.getBoundingClientRect()
      const trackHeight = rect.height > 0 ? rect.height : height
      if (trackHeight <= 2 * AXIS_PAD) return null
      const y = clientY - rect.top
      const fraction = Math.min(Math.max((y - AXIS_PAD) / (trackHeight - 2 * AXIS_PAD), 0), 1)
      // A pointer on a year's label maps to that year's EXACT fraction — the
      // floating label and the landing stay consistent (VAL-AXIS-012).
      const snapped = snapToYearFraction(years, fraction, trackHeight)
      return { y, fraction: snapped }
    },
    [height, years],
  )

  const scrollToFraction = useCallback(
    (fraction: number) => {
      const el = scrollEl()
      if (el === null) return
      el.scrollTop = fractionToScrollTop(layout, fraction)
    },
    [layout, scrollEl],
  )

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    const page = Math.max(0.01, Math.min(0.1, height / Math.max(layout.totalHeight, 1)))
    let next: number
    switch (event.key) {
      case 'ArrowUp':
      case 'ArrowLeft':
        next = scrollFraction - 0.01
        break
      case 'ArrowDown':
      case 'ArrowRight':
        next = scrollFraction + 0.01
        break
      case 'PageUp':
        next = scrollFraction - page
        break
      case 'PageDown':
        next = scrollFraction + page
        break
      case 'Home':
        next = 0
        break
      case 'End':
        next = 1
        break
      default:
        return
    }
    event.preventDefault()
    scrollToFraction(Math.min(1, Math.max(0, next)))
  }

  const endDrag = useCallback(() => {
    if (!draggingRef.current) return
    draggingRef.current = false
    setDragging(false)
    onDragChange?.(false)
  }, [onDragChange])

  // A drag that never sees pointerup (view switch mid-drag) must not leave the
  // grid's fetch pipeline suspended forever.
  useEffect(() => {
    return () => {
      if (draggingRef.current) {
        draggingRef.current = false
        onDragChange?.(false)
      }
    }
  }, [onDragChange])

  if (model.totalItems === 0 || height <= 0) return null

  const expanded = hovering || dragging
  const floating = spot === null ? null : bucketAtFraction(layout, spot.fraction)
  const currentBucket = bucketAtFraction(layout, scrollFraction)

  return (
    <div
      className={`axis${expanded ? ' is-expanded' : ''}${dragging ? ' is-dragging' : ''}`}
      role="slider"
      tabIndex={0}
      aria-label="时间轴"
      aria-orientation="vertical"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(scrollFraction * 100)}
      aria-valuetext={currentBucket === null ? '未定位' : formatYearMonth(currentBucket.year, currentBucket.month)}
      onPointerEnter={(e) => {
        setHovering(true)
        setSpot(fractionAt(e.clientY))
      }}
      onPointerLeave={() => {
        setHovering(false)
        if (!draggingRef.current) setSpot(null)
      }}
      onPointerDown={(e) => {
        e.preventDefault()
        draggingRef.current = true
        setDragging(true)
        onDragChange?.(true)
        const next = fractionAt(e.clientY)
        setSpot(next)
        try {
          trackRef.current?.setPointerCapture?.(e.pointerId)
        } catch {
          // jsdom / captureless environments — the up/cancel still ends the drag.
        }
        if (next !== null) scrollToFraction(next.fraction)
      }}
      onPointerMove={(e) => {
        const next = fractionAt(e.clientY)
        setSpot(next)
        if (draggingRef.current && next !== null) scrollToFraction(next.fraction)
      }}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onKeyDown={onKeyDown}
      onWheel={(e) => {
        // The rail overlays the grid: forward wheel so it is not a dead zone.
        const el = scrollEl()
        if (el !== null) el.scrollTop += e.deltaY
      }}
    >
      <div ref={trackRef} className="axis-track">
        {years.map((y) => (
          <span
            key={y.year}
            className={`axis-year${y.year === currentYear ? ' is-current' : ''}`}
            style={{ top: labelTop(y.fraction, height) }}
            data-year={y.year}
          >
            {y.year}
          </span>
        ))}
        {expanded &&
          years.map((y) => (
            <span
              key={`density-${y.year}`}
              className="axis-density"
              style={{ top: labelTop(y.fraction, height) + 5, width: densityWidth(y.count, maxYearCount) }}
              data-year={y.year}
              aria-hidden="true"
            />
          ))}
        {expanded &&
          ticks.map((t) => (
            <i
              key={`tick-${t.year}-${t.month}`}
              className="axis-tick"
              style={{ top: labelTop(t.fraction, height) }}
              data-year={t.year}
              data-month={t.month}
              aria-hidden="true"
            />
          ))}
        {spot !== null && <div className="axis-band" style={{ top: Math.max(0, spot.y - 12) }} />}
        {spot !== null && floating !== null && (
          <div className="axis-float" style={{ top: spot.y }}>
            {formatYearMonth(floating.year, floating.month)}
          </div>
        )}
      </div>
    </div>
  )
}
