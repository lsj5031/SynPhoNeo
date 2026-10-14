import type { AppState } from '../../app/store'

/**
 * Filter-domain constants + helpers (PRD §5.5/§7.3). The seven P0 dimension
 * buttons; a dimension whose facet key is missing from /api/facets is not
 * rendered (VAL-FLT-002/UI-011) — the mapping lives in the ChipBar so it can
 * react to the facets response. Rating is static 1–5 with no facet dependency
 * (VAL-FLT-003): its button renders from `hasRating`, its rows never fetch.
 */

export type ConditionDimension = 'albumIds' | 'personIds' | 'cameraIds' | 'lensIds' | 'tagIds' | 'ratings'

/** Fixed 1–5 rating scale (PRD §5.5 评分 多选 1~5). */
export const RATING_VALUES: readonly number[] = [1, 2, 3, 4, 5]

/** True when any filter condition exists (清空/empty-state visibility, §7.3). */
export function hasAnyCondition(
  state: Pick<AppState, ConditionDimension | 'dateFrom' | 'dateTo' | 'folderId' | 'itemType'>,
): boolean {
  return (
    state.albumIds.length > 0 ||
    state.personIds.length > 0 ||
    state.cameraIds.length > 0 ||
    state.lensIds.length > 0 ||
    state.tagIds.length > 0 ||
    state.ratings.length > 0 ||
    state.itemType !== null ||
    state.dateFrom !== null ||
    state.dateTo !== null ||
    state.folderId !== null
  )
}

/** Seconds at 00:00:00 UTC of the given year (D12: local encoded as UTC). */
export function startOfYearUtc(year: number): number {
  return Date.UTC(year, 0, 1) / 1000
}

/** Last second of the given year (day-inclusive end boundary, D23). */
export function endOfYearUtc(year: number): number {
  return Date.UTC(year, 11, 31, 23, 59, 59) / 1000
}

/** Last 30 days: from now−29d 00:00:00 to now (PRD §7.3 近 30 天). */
export function last30DaysUtc(): { from: number; to: number } {
  const now = Date.now() / 1000
  return { from: now - 29 * 86_400, to: now }
}

/** Date quick items: 今年 / 去年 / 近 30 天 (PRD §7.3). */
export interface DateQuickItem {
  label: string
  from: number
  to: number
}

export function dateQuickItems(now: Date = new Date()): DateQuickItem[] {
  const year = now.getUTCFullYear()
  return [
    { label: '今年', from: startOfYearUtc(year), to: endOfYearUtc(year) },
    { label: '去年', from: startOfYearUtc(year - 1), to: endOfYearUtc(year - 1) },
    { label: '近 30 天', ...last30DaysUtc() },
  ]
}

/** `YYYY-MM-DD` → seconds at 00:00:00 UTC of that day (D12). */
export function dateInputToSeconds(value: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const [year, month, day] = value.split('-').map(Number)
  if (year < 1970 || month < 1 || month > 12 || day < 1 || day > 31) return null
  return Date.UTC(year, month - 1, day) / 1000
}

/** Seconds → `YYYY-MM-DD` (UTC, D12). */
export function secondsToDateInput(seconds: number | null): string {
  if (seconds === null) return ''
  return new Date(seconds * 1000).toISOString().slice(0, 10)
}

/** Chip label for a date-range condition, e.g. 「2023-01-01 — 2023-12-31」. */
export function dateRangeLabel(from: number | null, to: number | null): string {
  const fromLabel = secondsToDateInput(from)
  const toLabel = secondsToDateInput(to)
  if (fromLabel !== '' && toLabel !== '') return `${fromLabel} — ${toLabel}`
  return `${fromLabel}${toLabel}`
}
