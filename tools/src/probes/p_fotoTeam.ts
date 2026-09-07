/**
 * Probes: SYNO.FotoTeam.* mirror (research #29/#30) — the isolated test
 * account must behave GRACEFULLY (empty data or a documented error code),
 * never a transport surprise. This is the ground truth for the gateway's
 * space=shared routing (VAL-GW-011).
 */

import type { CallParams, ProbeContext, ProbeModule } from './types.js'
import { dataList } from './types.js'

async function run(ctx: ProbeContext): Promise<string[]> {
  const lines: string[] = []
  const v = ctx.state.apiVersions

  const probes: Array<{ label: string; api: string; version: number; method: string; params?: CallParams }> = [
    { label: 'Browse.Item list', api: 'SYNO.FotoTeam.Browse.Item', version: v['SYNO.FotoTeam.Browse.Item'] ?? 7, method: 'list', params: { offset: 0, limit: 5, additional: ['thumbnail'] } },
    { label: 'Browse.Timeline get', api: 'SYNO.FotoTeam.Browse.Timeline', version: v['SYNO.FotoTeam.Browse.Timeline'] ?? 6, method: 'get' },
    { label: 'Search.Filter list', api: 'SYNO.FotoTeam.Search.Filter', version: v['SYNO.FotoTeam.Search.Filter'] ?? 4, method: 'list' },
    { label: 'Search.Search count_item', api: 'SYNO.FotoTeam.Search.Search', version: v['SYNO.FotoTeam.Search.Search'] ?? 7, method: 'count_item', params: { keyword: 'synphoneo' } },
    { label: 'Browse.Folder list', api: 'SYNO.FotoTeam.Browse.Folder', version: v['SYNO.FotoTeam.Browse.Folder'] ?? 2, method: 'list', params: { id: 0, offset: 0, limit: 100 } },
    { label: 'UserInfo me', api: 'SYNO.FotoTeam.UserInfo', version: v['SYNO.FotoTeam.UserInfo'] ?? 1, method: 'me' },
  ]

  const summary: Record<string, unknown> = {}
  for (const p of probes) {
    const res = await ctx.call(p.api, p.version, p.method, p.params)
    const rows = dataList(res.data).length
    const dataShape = res.data && typeof res.data === 'object' ? Object.keys(res.data as Record<string, unknown>).join(',') : JSON.stringify(res.data)
    summary[p.label] = { success: res.success, code: res.error?.code ?? null, rows, dataShape }
    lines.push(`FotoTeam ${p.label}: success=${res.success} code=${res.error?.code ?? '-'} rows=${rows} data keys=[${dataShape}]`)
    if (res.success && rows > 0) {
      lines.push(`  first row: ${JSON.stringify(dataList(res.data)[0]).slice(0, 200)}`)
    }
  }
  lines.push(
    `→ isolated-account shared-space behavior: ${Object.entries(summary).every(([, s]) => (s as { success: boolean }).success || (s as { code: number | null }).code !== null) ? 'every call answered with success/empty or a documented code — graceful' : 'unexpected shapes above'}`,
  )
  ctx.fixture('fototeam-probes.json', summary)
  return lines
}

export const fotoTeamProbe: ProbeModule = { name: 'fotoTeam', run }
