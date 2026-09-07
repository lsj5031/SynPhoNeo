/**
 * Probe: Photos-specific 4xx semantics (research #31) — bogus method (103?),
 * bogus version (104?), bogus API (102?), bad ids on the read surfaces.
 * The gateway's error envelope needs the REAL codes per API, not the Auth
 * 4xx table's meanings (PM-REPO warns they differ).
 */

import type { ProbeContext, ProbeModule } from './types.js'
import { dataList } from './types.js'

async function run(ctx: ProbeContext): Promise<string[]> {
  const lines: string[] = []
  const itemV = ctx.state.apiVersions['SYNO.Foto.Browse.Item'] ?? 7
  const folderV = ctx.state.apiVersions['SYNO.Foto.Browse.Folder'] ?? 2
  const thumbV = ctx.state.apiVersions['SYNO.Foto.Thumbnail'] ?? 2

  const bogusMethod = await ctx.client.callRaw('SYNO.Foto.Browse.Item', itemV, 'definitely_not_a_method', {})
  lines.push(`bogus method (Browse.Item definitely_not_a_method): success=${bogusMethod.json.success} code=${bogusMethod.json.error?.code} (103 expected)`)

  const bogusVersion = await ctx.client.callRaw('SYNO.Foto.Browse.Item', 99, 'list', { offset: 0, limit: 1 })
  lines.push(`bogus version (Browse.Item v99 list): success=${bogusVersion.json.success} code=${bogusVersion.json.error?.code} (104 expected)`)

  const bogusApi = await ctx.client.callRaw('SYNO.Foto.DefinitelyNot', 1, 'list', {})
  lines.push(`bogus API (SYNO.Foto.DefinitelyNot): success=${bogusApi.json.success} code=${bogusApi.json.error?.code} (102 expected)`)

  const badItem = await ctx.client.callRaw('SYNO.Foto.Browse.Item', itemV, 'get', { id: [999999999], additional: ['thumbnail'] })
  const badItemCount = dataList(badItem.json.data).length
  lines.push(`bad item id (get id=[999999999]): success=${badItem.json.success} code=${badItem.json.error?.code} rows=${badItemCount} (Photos-level 404 "item not found"?)`)

  const badExif = await ctx.client.callRaw('SYNO.Foto.Browse.Item', itemV, 'get_exif', { id: 999999999 })
  lines.push(`bad item id (get_exif id=999999999): success=${badExif.json.success} code=${badExif.json.error?.code}`)

  const badFolder = await ctx.client.callRaw('SYNO.Foto.Browse.Folder', folderV, 'get', { id: 999999999 })
  lines.push(`bad folder id (Folder get id=999999999): success=${badFolder.json.success} code=${badFolder.json.error?.code}`)

  const badCount = await ctx.client.callRaw('SYNO.Foto.Browse.Item', itemV, 'count_with_filter', { folder_filter: [999999999] })
  lines.push(`bad folder in count_with_filter: success=${badCount.json.success} code=${badCount.json.error?.code} data=${JSON.stringify(badCount.json.data)}`)

  const badThumb = await ctx.binary('SYNO.Foto.Thumbnail', thumbV, 'get', { id: 999999999, cache_key: '999999999_0', type: 'unit', size: 'sm' })
  lines.push(`bad item thumbnail (HTTP): status=${badThumb.status} content-type=${badThumb.headers['content-type'] ?? '?'} bytes=${badThumb.bytes.length}`)

  ctx.fixture('error-codes.json', {
    bogus_method: { success: bogusMethod.json.success, code: bogusMethod.json.error?.code ?? null },
    bogus_version: { success: bogusVersion.json.success, code: bogusVersion.json.error?.code ?? null },
    bogus_api: { success: bogusApi.json.success, code: bogusApi.json.error?.code ?? null },
    bad_item_get: { success: badItem.json.success, code: badItem.json.error?.code ?? null, rows: badItemCount },
    bad_item_get_exif: { success: badExif.json.success, code: badExif.json.error?.code ?? null },
    bad_folder_get: { success: badFolder.json.success, code: badFolder.json.error?.code ?? null },
    bad_folder_count_with_filter: { success: badCount.json.success, code: badCount.json.error?.code ?? null },
    bad_thumbnail_http_status: badThumb.status,
  })
  return lines
}

export const errorsProbe: ProbeModule = { name: 'errors', run }
