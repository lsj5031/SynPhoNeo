import type { Bucket } from '../../api/types'
import { bucketIndexAtScrollTop, yAtOffset, type Layout } from '../timeline/layout'

/**
 * Time axis model — PRD §5.3/§7.4, D10. Axis coordinates map to the grid by
 * PHOTO COUNT, never calendar time. The axis consumes whatever buckets the
 * timeline provides (filtered or not — the redraw mechanism is "use the
 * current layout"): one year group per year present, positioned at its
 * cumulative-count fraction.
 *
 * Mapping (pure, unit-tested):
 *   year fraction = prefix(year) / totalItems               (count proportion)
 *   label top     = PAD + fraction × (track − 2·PAD), clamped so the extreme
 *                   labels stay fully inside the track
 *   pointer → scrollTop = the §6.2 pixel position of the item at the
 *                   proportional offset — dragging to a year's label lands the
 *                   viewport top EXACTLY on that year's first item, and the
 *                   sliver of track beyond the extreme labels clamps to the
 *                   ends (VAL-AXIS-020).
 */

/** Year label box height in px (12px type in a 14px line). */
export const LABEL_HEIGHT = 14

/**
 * Track inset at each end (half a label). Guarantees a clickable sliver of
 * empty track above the top label and below the bottom one — both jump to the
 * library ends — while middle fractions keep the count-proportional positions
 * the contract measures (±3pp tolerance covers the inset comfortably).
 */
export const AXIS_PAD = LABEL_HEIGHT / 2

/** Adjacent labels closer than this omit the later one (PRD §5.3). */
export const MIN_LABEL_GAP = 14

/** Adjacent month ticks closer than this omit the later one (M3, VAL-AXIS-015):
 *  ticks are 2px marks (not 14px labels), so dense regions keep distinct marks
 *  while sub-pixel clusters collapse instead of merging into a blob. */
export const MIN_TICK_GAP = 4

/** Density bar width bounds in px (M3, VAL-AXIS-016): the max-count year fills
 *  the bar slot; the floor keeps tiny years (e.g. 2017's 300 vs 2023's 4000)
 *  visible and comparable instead of vanishing. */
export const MAX_DENSITY_WIDTH = 24
export const MIN_DENSITY_WIDTH = 2

/**
 * Pointer snap tolerance around a year label's exact position (VAL-AXIS-012):
 * at realistic densities 1px of pointer error spans ~20 items, so a pointer
 * releasing ON a label (its 14px extent, or half a label above it) must map
 * to THAT year's first item — never one item short into the previous year.
 */
export const SNAP_ABOVE_PX = AXIS_PAD
export const SNAP_BELOW_PX = LABEL_HEIGHT

/**
 * Returns the exact fraction of a year whose label band contains the pointer
 * fraction (in px terms), or the fraction unchanged when it is between labels.
 */
export function snapToYearFraction(years: AxisYear[], fraction: number, trackHeight: number): number {
  const span = trackHeight - 2 * AXIS_PAD
  if (span <= 0) return fraction
  const px = fraction * span
  for (const year of years) {
    const yearPx = year.fraction * span
    if (px >= yearPx - SNAP_ABOVE_PX && px <= yearPx + SNAP_BELOW_PX) return year.fraction
  }
  return fraction
}

export interface AxisYear {
  year: number
  /** Σ bucket counts of the year. */
  count: number
  /** prefix(year) / totalItems — the count-proportional position (D10). */
  fraction: number
}

export interface AxisModel {
  /** Year groups top→bottom in bucket order (keyword's {0,0} sentinel included). */
  years: AxisYear[]
  totalItems: number
}

/** Groups consecutive buckets of the same year; fractions are prefix sums. */
export function buildAxisModel(layout: Layout): AxisModel {
  const years: AxisYear[] = []
  const total = layout.totalItems
  for (let k = 0; k < layout.buckets.length; k++) {
    const { year, count } = layout.buckets[k]
    const last = years[years.length - 1]
    if (last !== undefined && last.year === year) {
      last.count += count
    } else {
      years.push({ year, count, fraction: total > 0 ? layout.prefix[k] / total : 0 })
    }
  }
  return { years, totalItems: total }
}

/**
 * Label top for a fraction within a track of `trackHeight` px: the proportional
 * position, clamped so no label ever clips at the track edges (VAL-AXIS-004).
 */
export function labelTop(fraction: number, trackHeight: number): number {
  const raw = AXIS_PAD + fraction * (trackHeight - 2 * AXIS_PAD)
  return Math.min(Math.max(raw, 0), Math.max(0, trackHeight - LABEL_HEIGHT))
}

/**
 * Collision omission (PRD §5.3): a year renders only if its label sits ≥ 14px
 * below the last KEPT label — of two close neighbors, the LATER (lower) one is
 * omitted. Rendered labels are therefore always ≥ 14px apart.
 */
export function applyCollision(years: AxisYear[], trackHeight: number): AxisYear[] {
  const kept: AxisYear[] = []
  let lastTop = -Infinity
  for (const year of years) {
    const top = labelTop(year.fraction, trackHeight)
    if (top - lastTop >= MIN_LABEL_GAP) {
      kept.push(year)
      lastTop = top
    }
  }
  return kept
}

/**
 * The scroll position a fraction maps to — PRD §5.3「scrollTop = 比例 × 总高度」
 * realised through the §6.2 layout math: the item at the proportional offset,
 * at its row's pixel top. f = 0 is the very top of the grid; f = 1 runs to the
 * last item (the browser clamps to maximum scroll = the library's end).
 */
export function fractionToScrollTop(layout: Layout, fraction: number): number {
  if (layout.totalItems === 0) return 0
  const f = Math.min(Math.max(fraction, 0), 1)
  if (f <= 0) return 0
  return yAtOffset(layout, Math.round(f * layout.totalItems)).y
}

/** The bucket (year + month) a fraction lands on — the floating label (§7.4). */
export function bucketAtFraction(layout: Layout, fraction: number): Bucket | null {
  if (layout.totalItems === 0 || layout.buckets.length === 0) return null
  const f = Math.min(Math.max(fraction, 0), 1)
  if (f <= 0) return layout.buckets[0] ?? null
  const scrollTop = fractionToScrollTop(layout, f)
  return layout.buckets[bucketIndexAtScrollTop(layout, scrollTop)] ?? null
}

/** Year at the grid viewport's top — the axis highlight (VAL-AXIS-013). */
export function currentYearAtScrollTop(layout: Layout, scrollTop: number): number | null {
  if (layout.totalItems === 0 || layout.buckets.length === 0) return null
  const k = bucketIndexAtScrollTop(layout, scrollTop)
  const year = layout.buckets[k]?.year
  return typeof year === 'number' && year > 0 ? year : null
}

/** One month tick: its bucket's count-proportional fraction (D10, same as the
 *  year labels — ticks and labels can never disagree about positions). */
export interface AxisMonthTick {
  year: number
  month: number
  fraction: number
}

/** A tick per month bucket; the keyword pseudo-bucket (year 0) gets none. */
export function buildMonthTicks(layout: Layout): AxisMonthTick[] {
  const total = layout.totalItems
  const ticks: AxisMonthTick[] = []
  for (let k = 0; k < layout.buckets.length; k++) {
    const bucket = layout.buckets[k]!
    if (bucket.year <= 0) continue
    ticks.push({ year: bucket.year, month: bucket.month, fraction: total > 0 ? layout.prefix[k]! / total : 0 })
  }
  return ticks
}

/** Tick collision omission (same keep-first shape as year labels, tighter gap):
 *  a tick renders only if its mark sits ≥ MIN_TICK_GAP below the last kept one. */
export function applyTickCollision(ticks: AxisMonthTick[], trackHeight: number): AxisMonthTick[] {
  const kept: AxisMonthTick[] = []
  let lastTop = -Infinity
  for (const tick of ticks) {
    const top = labelTop(tick.fraction, trackHeight)
    if (top - lastTop >= MIN_TICK_GAP) {
      kept.push(tick)
      lastTop = top
    }
  }
  return kept
}

/** Density bar width for a year's count: linear in the max year, floored so
 *  tiny years stay visible (VAL-AXIS-016: monotonic is the minimum; the
 *  unclamped ratio tracks the count ratio). */
export function densityWidth(count: number, maxCount: number): number {
  if (maxCount <= 0) return MIN_DENSITY_WIDTH
  return Math.max(MIN_DENSITY_WIDTH, Math.round((count / maxCount) * MAX_DENSITY_WIDTH))
}

/** 「2019 年 3 月」 — floating label copy (§7.9: half-width digits, single spaces). */
export function formatYearMonth(year: number, month: number): string {
  return `${year} 年 ${month} 月`
}
