/**
 * Probe: Browse.Diff get_version / get (research #15) — incremental-sync
 * shapes (P1-optional in the PRD; recorded for API_MAP completeness).
 */

import type { ProbeContext, ProbeModule } from './types.js'
import { dataList } from './types.js'

async function run(ctx: ProbeContext): Promise<string[]> {
  const lines: string[] = []
  const diffV = ctx.state.apiVersions['SYNO.Foto.Browse.Diff'] ?? 7

  const version = await ctx.call('SYNO.Foto.Browse.Diff', diffV, 'get_version', {})
  lines.push(`Browse.Diff get_version v${diffV}: success=${version.success} data=${JSON.stringify(version.data)}`)
  ctx.fixture('diff-get-version.json', version.data)

  const get = await ctx.call('SYNO.Foto.Browse.Diff', diffV, 'get', { diff_version: 0, limit: 10, version_time: 0 })
  const items = dataList(get.data)
  lines.push(
    `Browse.Diff get diff_version=0 limit=10: success=${get.success} rows=${items.length} ` +
      `top-level keys=${get.data && typeof get.data === 'object' ? Object.keys(get.data as Record<string, unknown>).join(',') : '?'}`,
  )
  if (items[0]) lines.push(`  first row: ${JSON.stringify(items[0]).slice(0, 300)}`)
  ctx.fixture('diff-get.json', get.data)
  return lines
}

export const diffProbe: ProbeModule = { name: 'diff', run }
