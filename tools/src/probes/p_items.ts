/**
 * Probes: Browse.Item shapes (research §16 #6/#8) — list base fields vs
 * additional blocks, video_meta/video_convert, get, get_exif (top unknown),
 * and parameter-encoding leniency (quoted vs bare sort_by).
 */

import type { ProbeContext, ProbeModule } from './types.js'
import { dataList } from './types.js'

const GATEWAY_ADDITIONAL = ['thumbnail', 'resolution', 'orientation']
const FULL_ADDITIONAL = ['thumbnail', 'resolution', 'orientation', 'video_convert', 'video_meta', 'exif', 'tag', 'description']

interface ItemShape {
  id?: number
  filename?: string
  type?: string
  time?: number
  folder_id?: number
  additional?: {
    thumbnail?: { cache_key?: string; unit_id?: number; sm?: string; m?: string; xl?: string; preview?: string }
    resolution?: { width?: number; height?: number }
    orientation?: number
    video_meta?: unknown
    video_convert?: unknown
    exif?: unknown
  }
}

function describeItem(item: ItemShape): string {
  const th = item.additional?.thumbnail ?? {}
  return `id=${item.id} type=${item.type} time=${item.time} folder_id=${item.folder_id} cache_key=${th.cache_key} sm=${th.sm} m=${th.m} xl=${th.xl}`
}

async function run(ctx: ProbeContext): Promise<string[]> {
  const lines: string[] = []
  const versions = ctx.state.apiVersions
  const itemV = versions['SYNO.Foto.Browse.Item'] ?? 7

  // 1. Bare list — base fields only.
  const bare = await ctx.call('SYNO.Foto.Browse.Item', itemV, 'list', { offset: 0, limit: 5 })
  const bareItems = dataList(bare.data) as ItemShape[]
  lines.push(`Browse.Item list (no additional) v${itemV}: ${bareItems.length} items, bare keys=${bareItems[0] ? Object.keys(bareItems[0]).join(',') : '-'}`)
  ctx.fixture('item-list-bare.json', bare.data)

  // 2. Gateway-shaped page (the additional set the gateway will request).
  const page = await ctx.call('SYNO.Foto.Browse.Item', itemV, 'list', {
    offset: 0,
    limit: 5,
    sort_by: 'takentime',
    sort_direction: 'desc',
    additional: GATEWAY_ADDITIONAL,
  })
  const pageItems = dataList(page.data) as ItemShape[]
  lines.push(`Browse.Item list additional=${JSON.stringify(GATEWAY_ADDITIONAL)}: ${pageItems.length} items`)
  if (pageItems[0]) {
    lines.push(`  first: ${describeItem(pageItems[0])}`)
    ctx.state.samplePhoto = {
      id: pageItems[0].id!,
      unitId: pageItems[0].additional?.thumbnail?.unit_id,
      cacheKey: pageItems[0].additional?.thumbnail?.cache_key ?? '',
      time: pageItems[0].time ?? 0,
    }
  }
  ctx.fixture('item-list-page.json', page.data)

  // 3. Videos with full additional → video_meta / video_convert shapes.
  const videos = await ctx.call('SYNO.Foto.Browse.Item', itemV, 'list', {
    offset: 0,
    limit: 3,
    type: 'video',
    additional: FULL_ADDITIONAL,
  })
  const videoItems = dataList(videos.data) as ItemShape[]
  const v0 = videoItems[0]
  lines.push(`Browse.Item list type=video full-additional: ${videoItems.length} items`)
  if (v0) {
    lines.push(`  video_meta: ${JSON.stringify(v0.additional?.video_meta)}`)
    lines.push(`  video_convert: ${JSON.stringify(v0.additional?.video_convert)}`)
    ctx.state.sampleVideo = {
      id: v0.id!,
      unitId: v0.additional?.thumbnail?.unit_id,
      cacheKey: v0.additional?.thumbnail?.cache_key ?? '',
      time: v0.time ?? 0,
    }
  }
  ctx.fixture('item-list-video-full-additional.json', videos.data)

  // 4. get (single item, exif/rating readable? — research #8).
  if (ctx.state.samplePhoto) {
    const got = await ctx.call('SYNO.Foto.Browse.Item', itemV, 'get', {
      id: [ctx.state.samplePhoto.id],
      additional: ['thumbnail', 'exif', 'resolution', 'orientation'],
    })
    const gotItems = dataList(got.data) as ItemShape[]
    lines.push(`Browse.Item get id=[…] additional incl. exif: ${gotItems.length} items`)
    if (gotItems[0]) {
      lines.push(`  exif block: ${JSON.stringify(gotItems[0].additional?.exif)}`)
      lines.push(`  top-level keys include rating/favorite? ${Object.keys(gotItems[0]).filter((k) => k === 'rating' || k === 'favorite').join(',') || 'NO'}`)
    }
    ctx.fixture('item-get.json', got.data)
  }

  // 5. get_exif — RESOLVED (API_MAP §4.1): the ARRAY id spelling is canonical
  //    (`data.list[] = [{…, exif: [{key,value},…]}]`); the scalar spelling
  //    "succeeds" with `{"list":[]}` — a trap. The fixture is ONLY ever
  //    written from the array spelling; the scalar call is trap evidence.
  if (ctx.state.samplePhoto) {
    const arr = await ctx.call('SYNO.Foto.Browse.Item', itemV, 'get_exif', { id: [ctx.state.samplePhoto.id] })
    lines.push(`Browse.Item get_exif id=[array]: success=${arr.success} code=${arr.error?.code}`)
    if (arr.success) {
      const rows = dataList(arr.data) as { exif?: unknown }[]
      lines.push(`  rows=${rows.length} first-exif-keys=${rows[0]?.exif && Array.isArray(rows[0].exif) ? (rows[0].exif as { key: string }[]).slice(0, 3).map((t) => t.key).join('|') : '-'}`)
      ctx.fixture('item-get-exif.json', arr.data)
    }
    const scalar = await ctx.call('SYNO.Foto.Browse.Item', itemV, 'get_exif', { id: ctx.state.samplePhoto.id })
    const scalarEmpty = scalar.success && JSON.stringify(scalar.data) === '{"list":[]}'
    lines.push(`  scalar-spelling trap still present: success=${scalar.success} empty=${scalarEmpty} (never used as fixture source)`)
  }

  // 6. Encoding leniency (research #5): bare vs JSON-quoted vs single-quoted.
  //    encodeParam sends plain strings bare, so the variants are pre-encoded.
  const bareSort = await ctx.client.callRaw('SYNO.Foto.Browse.Item', itemV, 'list', { offset: 0, limit: 1, sort_by: 'takentime' })
  const quoted = await ctx.client.callRaw('SYNO.Foto.Browse.Item', itemV, 'list', { offset: 0, limit: 1, sort_by: '"takentime"' })
  const singleQuoted = await ctx.client.callRaw('SYNO.Foto.Browse.Item', itemV, 'list', { offset: 0, limit: 1, sort_by: "'takentime'" })
  lines.push(
    `sort_by encoding: bare success=${bareSort.json.success} (${bareSort.elapsedMs}ms); ` +
      `JSON-quoted success=${quoted.json.success} (${quoted.elapsedMs}ms); ` +
      `single-quoted success=${singleQuoted.json.success} code=${singleQuoted.json.error?.code}`,
  )
  return lines
}

export const itemsProbe: ProbeModule = { name: 'items', run }
