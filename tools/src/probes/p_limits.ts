/**
 * Probes (PRD #10): list_with_filter limit caps and the deep-offset
 * (offset=20000) p50 latency → decides the §5.3 per-month degradation.
 */

import type { ProbeContext, ProbeModule } from './types.js'
import { dataList, median } from './types.js'

const GATEWAY_ADDITIONAL = ['thumbnail', 'resolution', 'orientation']

async function run(ctx: ProbeContext): Promise<string[]> {
  const lines: string[] = []
  const itemV = ctx.state.apiVersions['SYNO.Foto.Browse.Item'] ?? 7

  // ---- limit caps -------------------------------------------------------------
  const caps: Array<{ requested: number; returned: number; ms: number }> = []
  for (const limit of [200, 500, 1000, 2000, 5000]) {
    const res = await ctx.client.callRaw(
      'SYNO.Foto.Browse.Item',
      itemV,
      'list_with_filter',
      { offset: 0, limit, additional: GATEWAY_ADDITIONAL },
      { timeoutMs: 60_000 },
    )
    const n = dataList(res.json.data).length
    caps.push({ requested: limit, returned: n, ms: res.elapsedMs })
    lines.push(`limit=${String(limit)} → returned=${String(n)} (${res.elapsedMs}ms)`)
    // Stop escalating once the server truncates below the request.
    if (res.json.success && n < limit) break
    if (!res.json.success) {
      lines.push(`  (limit=${String(limit)} failed code=${res.json.error?.code})`)
      break
    }
  }
  const honored = caps.filter((c) => c.returned === c.requested)
  const cap = honored.length > 0 ? honored[honored.length - 1]!.requested : 0
  lines.push(`max honored limit observed: ${String(cap)}${caps.some((c) => c.returned < c.requested) ? ` (server truncated at ${String(caps.find((c) => c.returned < c.requested)!.requested)} request)` : ' (no truncation seen up to 5000)'}`)
  ctx.fixture('item-list-limit-caps.json', caps)

  // ---- deep offset (PRD #10: offset=20000 p50) ---------------------------------
  // 20063 items → offset 20000 + limit 200 returns the last 63 (also an
  // end-of-library short-page sample).
  const deepSamples: number[] = []
  let deepReturned = 0
  for (let i = 0; i < 5; i++) {
    const res = await ctx.client.callRaw(
      'SYNO.Foto.Browse.Item',
      itemV,
      'list_with_filter',
      { offset: 20000, limit: 200, additional: GATEWAY_ADDITIONAL, sort_by: 'takentime', sort_direction: 'desc' },
      { timeoutMs: 60_000 },
    )
    deepReturned = dataList(res.json.data).length
    deepSamples.push(res.elapsedMs)
    lines.push(`offset=20000 sample ${i + 1}: ${res.elapsedMs}ms (returned=${String(deepReturned)})`)
  }
  const baseSamples: number[] = []
  for (let i = 0; i < 3; i++) {
    const res = await ctx.client.callRaw(
      'SYNO.Foto.Browse.Item',
      itemV,
      'list_with_filter',
      { offset: 0, limit: 200, additional: GATEWAY_ADDITIONAL, sort_by: 'takentime', sort_direction: 'desc' },
      { timeoutMs: 60_000 },
    )
    baseSamples.push(res.elapsedMs)
  }
  const deepP50 = median(deepSamples)
  const baseP50 = median(baseSamples)
  lines.push(
    `deep-offset p50 = ${deepP50}ms (5 samples) vs offset=0 p50 = ${baseP50}ms (3 samples) → ` +
      (deepP50 > 1000 ? 'OVER 1s → §5.3 per-month degradation ENABLED (PRD #10)' : 'within 1s → §5.3 degradation NOT required (record the number)'),
  )
  ctx.fixture('item-list-deep-offset-timings.json', { deepSamples, baseSamples, deepP50, baseP50, itemsReturnedAtDeepOffset: deepReturned })

  // count_with_filter timing for the same shape (「约 N 项」 latency).
  const count = await ctx.client.callRaw('SYNO.Foto.Browse.Item', itemV, 'count_with_filter', {}, { timeoutMs: 60_000 })
  lines.push(`count_with_filter {} (whole library): count=${String((count.json.data as { count?: number } | undefined)?.count)} (${count.elapsedMs}ms)`)
  return lines
}

export const limitsProbe: ProbeModule = { name: 'limits', run }
