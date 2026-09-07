/**
 * Probe: SYNO.API.Info per-API versions on this build (research §16 #1).
 * The version map feeds every later probe call and PRD §8.2's whitelist.
 */

import type { ProbeContext, ProbeModule } from './types.js'

/** Every API the product touches (PRD §8.2) + FileStation (tooling). */
const QUERIED = [
  'SYNO.API.Auth',
  'SYNO.Foto.Browse.Item',
  'SYNO.Foto.Browse.Timeline',
  'SYNO.Foto.Browse.Folder',
  'SYNO.Foto.Browse.Album',
  'SYNO.Foto.Browse.NormalAlbum',
  'SYNO.Foto.Browse.ConditionAlbum',
  'SYNO.Foto.Browse.Person',
  'SYNO.Foto.Browse.RecentlyAdded',
  'SYNO.Foto.Browse.Unit',
  'SYNO.Foto.Browse.Diff',
  'SYNO.Foto.Search.Filter',
  'SYNO.Foto.Search.Search',
  'SYNO.Foto.Thumbnail',
  'SYNO.Foto.Streaming',
  'SYNO.Foto.Download',
  'SYNO.Foto.UserInfo',
  'SYNO.Foto.Favorite',
  'SYNO.FotoTeam.Browse.Item',
  'SYNO.FotoTeam.Browse.Timeline',
  'SYNO.FotoTeam.Browse.Folder',
  'SYNO.FotoTeam.Search.Filter',
  'SYNO.FotoTeam.Search.Search',
  'SYNO.FotoTeam.Thumbnail',
  'SYNO.FotoTeam.Streaming',
  'SYNO.FotoTeam.Download',
  'SYNO.FileStation.Info',
  'SYNO.FileStation.List',
  'SYNO.FileStation.CreateFolder',
  'SYNO.FileStation.Delete',
  'SYNO.FileStation.Upload',
]

async function run(ctx: ProbeContext): Promise<string[]> {
  const json = await ctx.call('SYNO.API.Info', 1, 'query', { query: QUERIED.join(',') })
  ctx.fixture('api-info.json', json.data ?? json)
  const lines: string[] = []

  if (!json.success || typeof json.data !== 'object' || json.data === null) {
    lines.push(`API.Info query FAILED code=${json.error?.code}`)
    return lines
  }

  // data shape: { "SYNO.API.Auth": {path, maxVersion, minVersion, requestFormat?}, ... }
  const entries = Object.entries(json.data as Record<string, { maxVersion?: number; path?: string; requestFormat?: string }>)
  lines.push(`SYNO.API.Info query (${QUERIED.length} names) → ${entries.length} APIs`)
  for (const [api, info] of entries) {
    ctx.state.apiVersions[api] = info.maxVersion ?? 0
    lines.push(`  ${api}: maxVersion=${info.maxVersion} path=${info.path ?? '?'} requestFormat=${info.requestFormat ?? '?'}`)
  }
  const missing = QUERIED.filter((q) => !(q in ctx.state.apiVersions))
  if (missing.length > 0) lines.push(`  NOT PRESENT on this build: ${missing.join(', ')}`)
  return lines
}

export const apiInfoProbe: ProbeModule = { name: 'apiInfo', run }
