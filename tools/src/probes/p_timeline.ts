/**
 * Probes: the bucket APIs (PRD #6) — TOP M0 target: Browse.Timeline
 * get/get_with_filter on the POPULATED library, the list_basic_timeline_info
 * fallbacks, and RecentlyAdded.get_timeline as a third candidate.
 */

import type { ProbeContext, ProbeModule } from './types.js'
import { dataList } from './types.js'

/** Extracts bucket rows from a Timeline response — the key is `section` on
 * this build (live-verified; `list` was the empty-account readiness guess). */
function timelineRows(data: unknown): unknown[] {
  if (data && typeof data === 'object') {
    const rec = data as Record<string, unknown>
    if (Array.isArray(rec.section)) return rec.section
    if (Array.isArray(rec.list)) return rec.list
  }
  return []
}

async function run(ctx: ProbeContext): Promise<string[]> {
  const lines: string[] = []
  const versions = ctx.state.apiVersions
  const timelineV = versions['SYNO.Foto.Browse.Timeline'] ?? 6
  const itemV = versions['SYNO.Foto.Browse.Item'] ?? 7
  const recentV = versions['SYNO.Foto.Browse.RecentlyAdded'] ?? 6

  // 1. Browse.Timeline get — populated shape.
  const got = await ctx.call('SYNO.Foto.Browse.Timeline', timelineV, 'get', {})
  const gotList = timelineRows(got.data)
  const gotKeys = got.data && typeof got.data === 'object' ? Object.keys(got.data as Record<string, unknown>).join(',') : '?'
  lines.push(`Browse.Timeline get v${timelineV}: success=${got.success} data keys=[${gotKeys}] rows=${gotList.length}`)
  if (gotList.length > 0) {
    lines.push(`  first bucket: ${JSON.stringify(gotList[0])}`)
    lines.push(`  last bucket: ${JSON.stringify(gotList[gotList.length - 1])}`)
    lines.push(`  bucket keys: ${typeof gotList[0] === 'object' && gotList[0] !== null ? Object.keys(gotList[0] as Record<string, unknown>).join(',') : '?'}`)
    // Year totals for the fixture-distribution cross-check.
    const perYear = new Map<number, number>()
    for (const b of gotList) {
      const rec = b as Record<string, unknown>
      const y = Number(rec.year ?? rec['year'])
      const c = Number(rec.count ?? rec.item_count ?? rec['count'])
      if (Number.isFinite(y) && Number.isFinite(c)) perYear.set(y, (perYear.get(y) ?? 0) + c)
    }
    lines.push(`  per-year totals: ${[...perYear.entries()].sort((a, b) => b[0] - a[0]).map(([y, c]) => `${y}:${c}`).join(' ')}`)
    lines.push(`  grand total: ${[...perYear.values()].reduce((a, b) => a + b, 0)} (expected ≈ 20,063)`)
  }
  ctx.fixture('timeline-get.json', got.data)

  // 2. get_with_filter with one month window (2023-05 — heaviest year).
  const may = ctx.state.timeBuckets.find((t) => t.year === 2023 && t.month === 5)
  const filterParams = may ? { time: [{ start_time: may.start_time, end_time: may.end_time }] } : {}
  const filtered = await ctx.call('SYNO.Foto.Browse.Timeline', timelineV, 'get_with_filter', filterParams)
  const filteredList = timelineRows(filtered.data)
  lines.push(
    `Browse.Timeline get_with_filter time=[2023-05]: success=${filtered.success} ` +
      `buckets=${filteredList.length} first=${JSON.stringify(filteredList[0] ?? null)}`,
  )
  ctx.fixture('timeline-get-with-filter.json', filtered.data)

  // 3. list_basic_timeline_info + _with_filter (fallback candidate).
  const basic = await ctx.call('SYNO.Foto.Browse.Item', itemV, 'list_basic_timeline_info', {})
  const basicList = dataList(basic.data)
  lines.push(`Browse.Item list_basic_timeline_info v${itemV}: success=${basic.success} rows=${basicList.length} first=${JSON.stringify(basicList[0] ?? null)}`)
  ctx.fixture('item-list-basic-timeline-info.json', basic.data)

  const basicFiltered = await ctx.call('SYNO.Foto.Browse.Item', itemV, 'list_basic_timeline_info_with_filter', filterParams)
  const basicFilteredList = dataList(basicFiltered.data)
  lines.push(
    `Browse.Item list_basic_timeline_info_with_filter time=[2023-05]: success=${basicFiltered.success} ` +
      `rows=${basicFilteredList.length} first=${JSON.stringify(basicFilteredList[0] ?? null)}`,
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
