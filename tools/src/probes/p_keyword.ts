/**
 * Probes: the keyword-search surface (research §16 keyword + #16/#17) —
 * what `synphoneo` matches, keyword encoding, timeline_group_unit variants,
 * facet-parameter acceptance (D3 evidence), and suggest.
 */

import type { ProbeContext, ProbeModule } from './types.js'
import { dataList } from './types.js'

async function run(ctx: ProbeContext): Promise<string[]> {
  const lines: string[] = []
  const searchV = ctx.state.apiVersions['SYNO.Foto.Search.Search'] ?? 7

  // 1. Bare vs JSON-quoted keyword encoding.
  const bare = await ctx.call('SYNO.Foto.Search.Search', searchV, 'count_item', { keyword: 'synphoneo' })
  const quoted = await ctx.client.callRaw('SYNO.Foto.Search.Search', searchV, 'count_item', { keyword: '"synphoneo"' })
  const bareCount = (bare.data as { count?: number } | undefined)?.count
  const quotedCount = (quoted.json.data as { count?: number } | undefined)?.count
  lines.push(
    `count_item keyword=synphoneo: bare→count=${String(bareCount)} success=${bare.success}; JSON-quoted→count=${String(quotedCount)} success=${quoted.json.success} ` +
      `(expected ≈ 40 seeded synphoneo_* files; both spellings accepted = lenient)`,
  )
  ctx.fixture('search-count-item.json', bare.data)

  // 2. list_item page.
  const list = await ctx.call('SYNO.Foto.Search.Search', searchV, 'list_item', {
    keyword: 'synphoneo',
    offset: 0,
    limit: 5,
    additional: ['thumbnail', 'resolution', 'orientation'],
  })
  const items = dataList(list.data)
  const first = items[0] as Record<string, unknown> | undefined
  lines.push(`list_item keyword=synphoneo limit=5: success=${list.success} items=${items.length} first id=${String(first?.id)} filename=${String(first?.filename)}`)
  lines.push(`  list top-level keys: ${list.data && typeof list.data === 'object' ? Object.keys(list.data as Record<string, unknown>).join(',') : '?'}`)
  ctx.fixture('search-list-item-keyword.json', list.data)

  // 3. Does keyword match EXIF camera strings? (keyword surface evidence)
  const cameraHit = await ctx.call('SYNO.Foto.Search.Search', searchV, 'count_item', { keyword: 'ILCE-7M4' })
  const camCount = (cameraHit.data as { count?: number } | undefined)?.count
  lines.push(`count_item keyword=ILCE-7M4 (camera model): count=${String(camCount)} — ${camCount ? 'keyword matches EXIF/model data' : 'keyword does NOT match camera model'}`)

  // 4. Filename prefix — IMG (≈ 20,023 files).
  const imgHit = await ctx.call('SYNO.Foto.Search.Search', searchV, 'count_item', { keyword: 'IMG' })
  lines.push(`count_item keyword=IMG (filename prefix): count=${String((imgHit.data as { count?: number } | undefined)?.count)} — filename matching evidence`)

  // 5. timeline_group_unit variants (shape for keyword-mode buckets).
  for (const unit of ['day', 'month', 'year']) {
    const grouped = await ctx.call('SYNO.Foto.Search.Search', searchV, 'list_item', {
      keyword: 'synphoneo',
      offset: 0,
      limit: 5,
      timeline_group_unit: unit,
      additional: ['thumbnail'],
    })
    const rows = dataList(grouped.data)
    lines.push(
      `list_item timeline_group_unit=${unit}: success=${grouped.success} rows=${rows.length} ` +
        `first=${JSON.stringify(rows[0] ?? null)?.slice(0, 200)}`,
    )
    if (unit === 'month') ctx.fixture('search-list-item-grouped-month.json', grouped.data)
  }

  // 6. Facet acceptance: keyword + camera filter param (D3 exclusivity check).
  if (ctx.state.cameraId !== undefined) {
    const withCamera = await ctx.call('SYNO.Foto.Search.Search', searchV, 'list_item', {
      keyword: 'synphoneo',
      offset: 0,
      limit: 5,
      camera: [ctx.state.cameraId],
    })
    const rows = dataList(withCamera.data)
    lines.push(
      `list_item keyword + camera=[${ctx.state.cameraId}]: success=${withCamera.success} rows=${rows.length} code=${withCamera.error?.code} ` +
        `(${withCamera.success ? 'param accepted — record whether it filtered' : 'param rejected — D3 keyword-exclusive confirmed'})`,
    )
  }

  // 7. suggest (autocomplete).
  const suggest = await ctx.call('SYNO.Foto.Search.Search', searchV, 'suggest', { keyword: 'synphoneo' })
  lines.push(`suggest keyword=synphoneo: success=${suggest.success} data=${JSON.stringify(suggest.data)?.slice(0, 200)}`)
  ctx.fixture('search-suggest.json', suggest.data)
  return lines
}

export const keywordProbe: ProbeModule = { name: 'keyword', run }
