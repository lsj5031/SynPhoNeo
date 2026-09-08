/**
 * D12 boundary probe (follow-up 2) — proves the time-filter day-granularity
 * rule found by p_followup: end_time is DAY-INCLUSIVE (end=Jun-1 00:00 pulled
 * in Jun-1's 11 items → 357). Sending end_time = LAST SECOND of the wanted
 * end day must scope ALL surfaces to EXACTLY that month (2023-05 = 346), and
 * the newest in-window item (desc offset=0) gives the 23:30-local month-bucket
 * verdict (D12).
 */

import type { ProbeContext, ProbeModule } from './types.js'
import { dataList } from './types.js'

const MAY_START = Math.floor(Date.UTC(2023, 4, 1) / 1000) // 1682899200
/** DAY-INCLUSIVE end: last second of May 31 — NOT Jun 1 00:00. */
const MAY_END_INCLUSIVE = Math.floor(Date.UTC(2023, 4, 31, 23, 59, 59) / 1000) // 1685577599
const WINDOW = [{ start_time: MAY_START, end_time: MAY_END_INCLUSIVE }]

async function run(ctx: ProbeContext): Promise<string[]> {
  const lines: string[] = []
  const itemV = ctx.state.apiVersions['SYNO.Foto.Browse.Item'] ?? 7
  const timelineV = ctx.state.apiVersions['SYNO.Foto.Browse.Timeline'] ?? 6

  const cnt = await ctx.call('SYNO.Foto.Browse.Item', itemV, 'count_with_filter', { time: WINDOW })
  const mayExact = (cnt.data as { count?: number } | undefined)?.count ?? -1
  lines.push(`count_with_filter end=May-31T23:59:59: count=${mayExact} (follow-up end=Jun-1 00:00 gave 357 → day-inclusive rule means this = exact May)`)

  const tl = await ctx.call('SYNO.Foto.Browse.Timeline', timelineV, 'get_with_filter', { time: WINDOW })
  const entries: Array<{ year?: number; month?: number; item_count?: number }> = []
  const section = (tl.data as { section?: Array<{ list?: unknown }> } | undefined)?.section
  for (const chunk of Array.isArray(section) ? section : []) {
    for (const e of Array.isArray(chunk.list) ? chunk.list : []) entries.push(e as never)
  }
  const months = [...new Set(entries.map((e) => `${e.year}-${String(e.month).padStart(2, '0')}`))]
  const sum = entries.reduce((a, e) => a + (e.item_count ?? 0), 0)
  lines.push(
    `Timeline get_with_filter end=May-31T23:59:59: entries=${entries.length} months=[${months.join(', ')}] sum=${sum} → ` +
      `${months.length === 1 && months[0] === '2023-05' ? 'DAY-INCLUSIVE RULE CONFIRMED — exact-month scoping works with end=last-second ✓' : 'rule NOT confirmed — see months above'}`,
  )

  const last = await ctx.call('SYNO.Foto.Browse.Item', itemV, 'list_with_filter', {
    time: WINDOW,
    offset: 0,
    limit: 1,
    sort_by: 'takentime',
    sort_direction: 'desc',
    additional: ['thumbnail'],
  })
  const rows = dataList(last.data) as Array<{ id?: number; time?: number; filename?: string }>
  const item = rows[0]
  if (item?.time !== undefined) {
    const d = new Date(item.time * 1000)
    const hour = d.getUTCHours()
    const verdict =
      d.getUTCMonth() + 1 === 5
        ? hour >= 16
          ? `D12 CONFIRMED — ${d.toISOString()} is a late-evening local item INSIDE its wall-clock month bucket (time = local-as-UTC)`
          : `month OK but newest item is ${String(hour)}:00 UTC — inconclusive for the 23:30-local rule (needs an item ≥16:00 UTC in-window)`
        : 'month mismatch — D12 violated'
    lines.push(`D12 boundary: newest 2023-05 item id=${String(item.id)} ${String(item.filename ?? '')} time=${String(item.time)} → ${d.toISOString()} (UTC hour=${String(hour)}) → ${verdict}`)
    ctx.fixture('timezone-boundary-item.json', item)
  }
  return lines
}

export const d12BoundaryProbe: ProbeModule = { name: 'd12boundary', run }
