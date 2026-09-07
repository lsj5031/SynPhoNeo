/**
 * Probes: timezone semantics (research #27/#28, PRD §8.4 #1 / D12) —
 *  1. Month-bucket boundary: take one month bucket, fetch its LATEST item;
 *     if the item's UTC-decoded wall clock runs into the late evening
 *     (≥ 16:00 UTC would cross midnight at UTC+8) and STILL belongs to the
 *     bucket month, then `time` is local-wall-clock-as-UTC and buckets use
 *     the same encoding (D12 CONFIRMED). If the latest in-bucket item caps at
 *     15:59 UTC, DSM bucketed in true UTC instead.
 *  2. EXIF offset ≠ 0: the zz-probe-small image (DateTimeOriginal
 *     2023-06-01 02:00 +08:00) — which month bucket did the indexer give it?
 *     May ⇒ offset honored (`time` = 2023-05-31 18:00Z); June ⇒ ignored.
 */

import type { ProbeContext, ProbeModule } from './types.js'
import { dataList } from './types.js'

async function run(ctx: ProbeContext): Promise<string[]> {
  const lines: string[] = []
  const itemV = ctx.state.apiVersions['SYNO.Foto.Browse.Item'] ?? 7

  // 1. Latest item of the 2023-05 bucket (heaviest year; uniform all-hours
  //    fixture times make the boundary statistically decisive).
  const may = ctx.state.timeBuckets.find((t) => t.year === 2023 && t.month === 5)
  if (may) {
    const countRes = await ctx.call('SYNO.Foto.Browse.Item', itemV, 'count_with_filter', {
      time: [{ start_time: may.start_time, end_time: may.end_time }],
    })
    const count = (countRes.data as { count?: number } | undefined)?.count ?? 0
    const last = await ctx.call('SYNO.Foto.Browse.Item', itemV, 'list_with_filter', {
      time: [{ start_time: may.start_time, end_time: may.end_time }],
      offset: Math.max(0, count - 1),
      limit: 1,
      sort_by: 'takentime',
      sort_direction: 'desc',
      additional: ['thumbnail'],
    })
    const rows = dataList(last.data) as Array<{ id?: number; time?: number; filename?: string }>
    const item = rows[0]
    if (item?.time !== undefined) {
      const d = new Date(item.time * 1000)
      const utcMonth = d.getUTCMonth() + 1
      const hour = d.getUTCHours()
      const verdict =
        utcMonth === 5
          ? hour >= 16
            ? 'D12 CONFIRMED: late-evening local item lives in its wall-clock month bucket (time = local-as-UTC)'
            : 'bucket month matches; latest item is early — inconclusive for the +8 boundary (re-check another month)'
          : `bucket month = ${String(utcMonth)} ≠ 5 → DSM bucketed in true UTC (D12 VIOLATED — needs a PRD §13 decision)`
      lines.push(
        `2023-05 bucket: count=${String(count)}; latest item id=${String(item.id)} time=${String(item.time)} → ` +
          `${d.toISOString()} UTC (UTC hour=${String(hour)}) → ${verdict}`,
      )
      ctx.fixture('timezone-boundary-item.json', item)
    }
    // Cross-check: FIRST item of the NEXT month must start ≥ end_time.
    const june = ctx.state.timeBuckets.find((t) => t.year === 2023 && t.month === 6)
    if (june) {
      const firstJune = await ctx.call('SYNO.Foto.Browse.Item', itemV, 'list_with_filter', {
        time: [{ start_time: june.start_time, end_time: june.end_time }],
        offset: 0,
        limit: 1,
        sort_by: 'takentime',
        sort_direction: 'asc',
        additional: ['thumbnail'],
      })
      const firstRows = dataList(firstJune.data) as Array<{ time?: number }>
      const t = firstRows[0]?.time
      if (t !== undefined) {
        lines.push(
          `contiguity: first 2023-06 item time=${String(t)} (${new Date(t * 1000).toISOString()}) vs bucket start=${String(june.start_time)} ` +
            `(${new Date(june.start_time * 1000).toISOString()}) → ${t >= june.start_time ? 'inside ✓' : 'OUTSIDE bucket bounds'}`,
        )
      }
    }
  } else {
    lines.push('no 2023-05 bucket in facet time — boundary probe skipped')
  }

  // 2. EXIF offset probe on the tiny image (if indexed).
  if (ctx.state.tiny) {
    const got = await ctx.call('SYNO.Foto.Browse.Item', itemV, 'get', { id: [ctx.state.tiny.itemId], additional: ['exif', 'thumbnail'] })
    const rows = dataList(got.data) as Array<Record<string, unknown>>
    const item = rows[0]
    if (item) {
      const time = Number(item.time)
      const exif = (item.additional as { exif?: Record<string, unknown> } | undefined)?.exif
      const month = new Date(time * 1000).getUTCMonth() + 1
      lines.push(
        `EXIF-offset probe image: time=${String(time)} → ${new Date(time * 1000).toISOString()} (UTC month=${String(month)}) ` +
          `additional.exif=${JSON.stringify(exif ?? null)?.slice(0, 300)}`,
      )
      lines.push(
        `  → EXIF said 2023-06-01 02:00 (+08:00). ${month === 5 ? 'MAY bucket ⇒ DSM SUBTRACTED the offset (offset-honoring; time stored offset-corrected)' : month === 6 ? 'JUNE bucket ⇒ DSM IGNORED OffsetTimeOriginal (treated wall clock as local-as-UTC)' : 'unexpected month'}`,
      )
      ctx.fixture('timezone-offset-item.json', { time, exif: exif ?? null })
    }
  } else {
    lines.push('EXIF-offset probe: PENDING (probe image not indexed — TimeZoneOffset ≠ 0 semantics recorded as undetermined)')
  }
  return lines
}

export const timezoneProbe: ProbeModule = { name: 'timezone', run }
