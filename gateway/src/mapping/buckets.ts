import type { Bucket } from '../dto.js'

/**
 * Browse.Timeline get(_with_filter) → Bucket[] (API_MAP §4.2/§5, D23).
 *
 * The response is `data.section[]` — an array of PAGE CHUNKS whose `list[]`
 * holds per-DAY entries `{year, month, day, item_count}`. Aggregation:
 * flatten every chunk's list, DEDUPE by (year, month, day) keeping the FIRST
 * occurrence (mid-index re-snapshot duplicates inflate naive sums), then sum
 * item_count per (year, month), sorted descending.
 */

interface DayEntry {
  year?: unknown
  month?: unknown
  day?: unknown
  item_count?: unknown
}

interface SectionChunk {
  list?: DayEntry[] | unknown
}

function dayKey(entry: DayEntry): string {
  return `${String(entry.year)}-${String(entry.month)}-${String(entry.day)}`
}

export function mapTimelineSections(data: unknown): Bucket[] {
  if (data === null || typeof data !== 'object') return []
  const sections = (data as { section?: unknown }).section
  if (!Array.isArray(sections)) return []

  const monthCounts = new Map<string, { year: number; month: number; count: number }>()
  const seenDays = new Set<string>()
  for (const chunk of sections as SectionChunk[]) {
    const list = chunk?.list
    if (!Array.isArray(list)) continue
    for (const entry of list as DayEntry[]) {
      const year = entry?.year
      const month = entry?.month
      if (typeof year !== 'number' || typeof month !== 'number') continue
      const key = dayKey(entry)
      // D23: first occurrence wins — duplicate day-entries are the mid-index
      // transient; in the final state the dedupe is an identity operation.
      if (seenDays.has(key)) continue
      seenDays.add(key)
      const count = typeof entry.item_count === 'number' ? entry.item_count : 0
      const monthKey = `${year}-${month}`
      const aggregate = monthCounts.get(monthKey)
      if (aggregate === undefined) {
        monthCounts.set(monthKey, { year, month, count })
      } else {
        aggregate.count += count
      }
    }
  }

  return [...monthCounts.values()].sort((a, b) =>
    b.year !== a.year ? b.year - a.year : b.month - a.month,
  )
}

/**
 * Keyword mode has NO bucket shape on this build (API_MAP §4.4) — the PRD
 * fallback is a single pseudo-bucket from count_item. year/month 0 mark the
 * pseudo-bucket (the UI renders keyword results without month headers).
 */
export function pseudoBucket(count: number): Bucket[] {
  return [{ year: 0, month: 0, count }]
}
