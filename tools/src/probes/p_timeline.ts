/**
 * Probes: the bucket APIs (PRD #6) — TOP M0 target: Browse.Timeline
 * get/get_with_filter on the POPULATED library, the list_basic_timeline_info
 * fallbacks, and RecentlyAdded.get_timeline as a third candidate.
 *
 * Populated shape (live 2026-09-08): `data.section[]` is an array of CHUNKS
 * `{offset, limit, list: [{year, month, day, item_count}]}` — the bucket rows
 * are per-DAY entries nested one level down. Every chunk echoes offset=0 and
 * a varying `limit` (meaningless per-chunk pagination leftovers); the
 * meaningful payload is the flattened `list[]`. Mid-index, DSM re-snapshots
 * between chunk pages → the same (y,m,d) day-entry can appear in several
 * chunks with GROWING item_counts (naive sums inflated, e.g. 213,768 vs the
 * true 20,066); the final state is duplicate-free. Aggregation therefore
 * ALWAYS dedupes by (year, month, day), first occurrence wins.
 */

import type { ProbeContext, ProbeModule } from './types.js'
import { dataList } from './types.js'

/** Extracts bucket rows from a Timeline-style response — `section` on this
 * build (live-verified; `list` was the empty-account readiness guess). */
function timelineRows(data: unknown): unknown[] {
  if (data && typeof data === 'object') {
    const rec = data as Record<string, unknown>
    if (Array.isArray(rec.section)) return rec.section
    if (Array.isArray(rec.list)) return rec.list
  }
  return []
}

interface DayEntry {
  year: number
  month: number
  day: number
  item_count: number
}

interface Flat {
  chunks: number
  entries: DayEntry[]
  allOffsetsZero: boolean
  limits: number[]
}

/** Flattens the chunked `section[]` shape into day-entries. */
function flattenSections(data: unknown): Flat {
  const chunks = timelineRows(data)
  const entries: DayEntry[] = []
  let allOffsetsZero = true
  const limits: number[] = []
  for (const chunk of chunks) {
    const rec = chunk as Record<string, unknown>
    if (rec.offset !== 0) allOffsetsZero = false
    if (typeof rec.limit === 'number') limits.push(rec.limit)
    const list = Array.isArray(rec.list) ? rec.list : []
    for (const e of list) {
      const row = e as Record<string, unknown>
      if (typeof row.year === 'number' && typeof row.item_count === 'number') {
        entries.push({
          year: row.year,
          month: typeof row.month === 'number' ? row.month : 0,
          day: typeof row.day === 'number' ? row.day : 0,
          item_count: row.item_count,
        })
      }
    }
  }
  return { chunks: chunks.length, entries, allOffsetsZero, limits }
}

interface Agg {
  uniqueCount: number
  dupes: number
  naiveSum: number
  dedupedSum: number
  unique: DayEntry[]
  perYear: Array<{ year: number; total: number }>
  months: Array<{ key: string; count: number }>
}

/** Dedupes by (y,m,d) — first occurrence wins — and aggregates. */
function aggregate(entries: DayEntry[]): Agg {
  const byKey = new Map<string, DayEntry>()
  let naiveSum = 0
  for (const e of entries) {
    naiveSum += e.item_count
    const key = `${e.year}-${String(e.month).padStart(2, '0')}-${String(e.day).padStart(2, '0')}`
    if (!byKey.has(key)) byKey.set(key, e)
  }
  const unique = [...byKey.values()]
  const perYear = new Map<number, number>()
  const perMonth = new Map<string, number>()
  for (const e of unique) {
    perYear.set(e.year, (perYear.get(e.year) ?? 0) + e.item_count)
    const mk = `${e.year}-${String(e.month).padStart(2, '0')}`
    perMonth.set(mk, (perMonth.get(mk) ?? 0) + e.item_count)
  }
  return {
    uniqueCount: unique.length,
    dupes: entries.length - unique.length,
    naiveSum,
    dedupedSum: unique.reduce((a, e) => a + e.item_count, 0),
    unique,
    perYear: [...perYear.entries()].sort((a, b) => b[0] - a[0]).map(([year, total]) => ({ year, total })),
    months: [...perMonth.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)).map(([key, count]) => ({ key, count })),
  }
}

function fmtAgg(a: Agg): string[] {
  return [
    `day-entries: naive=${a.uniqueCount + a.dupes} unique(y,m,d)=${a.uniqueCount} duplicates=${a.dupes}`,
    `sum(item_count): naive=${a.naiveSum} deduped=${a.dedupedSum} (expected ≈ 20,066 seeded + probe leftovers)`,
    `per-year totals: ${a.perYear.map((p) => `${p.year}:${p.total}`).join(' ')}`,
  ]
}

async function run(ctx: ProbeContext): Promise<string[]> {
  const lines: string[] = []
  const versions = ctx.state.apiVersions
  const timelineV = versions['SYNO.Foto.Browse.Timeline'] ?? 6
  const itemV = versions['SYNO.Foto.Browse.Item'] ?? 7
  const recentV = versions['SYNO.Foto.Browse.RecentlyAdded'] ?? 6

  // 1. Browse.Timeline get — populated shape.
  const got = await ctx.call('SYNO.Foto.Browse.Timeline', timelineV, 'get', {})
  const gotKeys = got.data && typeof got.data === 'object' ? Object.keys(got.data as Record<string, unknown>).join(',') : '?'
  const flat = flattenSections(got.data)
  const agg = aggregate(flat.entries)
  lines.push(`Browse.Timeline get v${timelineV}: success=${got.success} data keys=[${gotKeys}] chunks=${flat.chunks} `)
  lines.push(
    `  chunk shape: {offset=${flat.allOffsetsZero ? 'always 0' : 'VARIES'}, limit∈{${[...new Set(flat.limits)].length} distinct}, list[]} — pagination leftovers, data lives in list[]`,
  )
  lines.push(...fmtAgg(agg).map((l) => `  ${l}`))
  if (agg.unique[0]) lines.push(`  first day-entry: ${JSON.stringify(agg.unique[0])}`)
  lines.push(`  day-entry keys: year,month,day,item_count (one row per DAY with items)`)
  ctx.fixture('timeline-get.json', got.data)

  // 2. get_with_filter with one month window (2023-05 — heaviest year).
  //    Verdict evidence: the flattened entries must contain ONLY that month
  //    and sum to that month's count — otherwise the filter is ignored.
  const may = ctx.state.timeBuckets.find((t) => t.year === 2023 && t.month === 5)
  const filterParams = may ? { time: [{ start_time: may.start_time, end_time: may.end_time }] } : {}
  const filtered = await ctx.call('SYNO.Foto.Browse.Timeline', timelineV, 'get_with_filter', filterParams)
  const filteredFlat = flattenSections(filtered.data)
  const filteredAgg = aggregate(filteredFlat.entries)
  const onlyMay = filteredAgg.months.every((m) => m.key === '2023-05')
  lines.push(
    `Browse.Timeline get_with_filter time=[2023-05]: success=${filtered.success} chunks=${filteredFlat.chunks} ` +
      `entries=${filteredAgg.uniqueCount + filteredAgg.dupes} distinct-months=[${filteredAgg.months.map((m) => m.key).join(', ') || 'none'}] ` +
      `sum=${filteredAgg.dedupedSum}`,
  )
  if (may) {
    lines.push(
      `  → ${onlyMay && filteredAgg.dedupedSum > 0 && filteredAgg.dedupedSum < agg.dedupedSum ? 'FILTER HONORED (only 2023-05 entries, sum < library total)' : filteredAgg.uniqueCount === 0 ? 'empty response' : 'FILTER IGNORED — response not scoped to 2023-05'}`,
    )
  }
  ctx.fixture('timeline-get-with-filter.json', filtered.data)

  // 3. list_basic_timeline_info + _with_filter (fallback candidate).
  //    KNOWN ISSUE (2026-09-08 orchestrator poll): with time=[2023-05] the
  //    filtered variant returned ALL rows — probe re-verifies with the same
  //    canonical encoding and records the row-count verdict precisely.
  const basic = await ctx.call('SYNO.Foto.Browse.Item', itemV, 'list_basic_timeline_info', {})
  const basicList = dataList(basic.data) as Array<{ id?: number; time?: number }>
  lines.push(
    `Browse.Item list_basic_timeline_info v${itemV}: success=${basic.success} rows=${basicList.length} ` +
      `row keys=[${basicList[0] ? Object.keys(basicList[0]).join(',') : '-'}] (one row per FILE — id/owner_user_id/time)`,
  )
  if (basicList.length > 0) {
    const times = basicList.map((r) => r.time ?? 0).filter((t) => t > 0)
    lines.push(
      `  time range: ${times.length ? `${new Date(Math.min(...times) * 1000).toISOString()} … ${new Date(Math.max(...times) * 1000).toISOString()}` : '-'} (epoch SECONDS, D12 local-as-UTC)`,
    )
  }
  ctx.fixture('item-list-basic-timeline-info.json', basic.data)

  const basicFiltered = await ctx.call('SYNO.Foto.Browse.Item', itemV, 'list_basic_timeline_info_with_filter', filterParams)
  const basicFilteredList = dataList(basicFiltered.data) as Array<{ time?: number }>
  const inWindow = may ? basicFilteredList.filter((r) => (r.time ?? 0) >= may.start_time && (r.time ?? 0) < may.end_time).length : 0
  lines.push(
    `Browse.Item list_basic_timeline_info_with_filter time=[2023-05]: success=${basicFiltered.success} ` +
      `rows=${basicFilteredList.length} rows-inside-2023-05=${inWindow} → ` +
      `${may && basicFilteredList.length === inWindow && inWindow > 0 ? 'FILTER HONORED' : 'FILTER IGNORED (returns whole library) — buckets from this method need client-side time slicing (PRD §13 D3)'}`,
  )
  ctx.fixture('item-list-basic-timeline-info-with-filter.json', basicFiltered.data)

  // 4. RecentlyAdded.get_timeline (third bucket candidate).
  const recent = await ctx.call('SYNO.Foto.Browse.RecentlyAdded', recentV, 'get_timeline', {})
  const recentList = timelineRows(recent.data)
  const recentKeys = recent.data && typeof recent.data === 'object' ? Object.keys(recent.data as Record<string, unknown>).join(',') : '?'
  lines.push(`Browse.RecentlyAdded get_timeline v${recentV}: success=${recent.success} data keys=[${recentKeys}] rows=${recentList.length} first=${JSON.stringify(recentList[0] ?? null)}`)
  ctx.fixture('recently-added-get-timeline.json', recent.data)
  return lines
}

export const timelineProbe: ProbeModule = { name: 'timeline', run }
