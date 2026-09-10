/**
 * Follow-up probes (2026-09-08 populated run gaps) — each one exists because
 * the main kit left a question open:
 *  1. unit-id space: Download unit_id=[<ITEM id>] returned the WRONG file —
 *     Download keys on `additional.thumbnail.unit_id`, not the item id.
 *     Re-probe Download (photo + video) and Streaming (both id spellings)
 *     with the REAL unit ids.
 *  2. get_exif shape: scalar id → success {list:[]} — try id=[array].
 *  3. Time-filter honor matrix: the main run's facet `time` was empty
 *     (recompute lag) so the filtered calls went out with NO filter. Re-test
 *     with a COMPUTED facet-equivalent window (UTC-midnight month bounds,
 *     D12): count_with_filter / list_with_filter / Timeline get_with_filter /
 *     list_basic_timeline_info_with_filter.
 *  4. D12 boundary sanity: OLDEST item of the 2023-05 window (offset
 *     mayCount-1 of the desc sort). Weak by construction — the authoritative
 *     23:30-local verdict is follow-up 2 (p_d12boundary, desc offset=0).
 *  5. Sub-240px original: re-create the tiny probe image, wait for its
 *     thumbnails to become READY, then probe sm/m/xl (the main run only saw
 *     the generating state → 404).
 */

import { execFile } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { CallParams, ProbeContext, ProbeModule } from './types.js'
import { dataList } from './types.js'
import { buildExifApp1, spliceExifIntoJpeg } from '../fixtures/exif.js'

const pExecFile = promisify(execFile)

const SMALL_FOLDER = '/home/Photos/zz-probe-small'
const TINY_FILENAME = 'ZZ_probe_tiny_20230601_020000.jpg'
const TINY_MTIME = Math.floor(Date.UTC(2023, 5, 1, 2, 0, 0) / 1000)

/** Computed facet-equivalent window for 2023-05 (D12: UTC-midnight bounds). */
const MAY_START = Math.floor(Date.UTC(2023, 4, 1) / 1000) // 1682899200
const MAY_END = Math.floor(Date.UTC(2023, 5, 1) / 1000) // 1685577600
const MAY_WINDOW = [{ start_time: MAY_START, end_time: MAY_END }]

function sniff(bytes: Uint8Array): string {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8) return 'JPEG'
  if (bytes.length >= 12 && Buffer.from(bytes.subarray(4, 8)).toString('latin1') === 'ftyp') {
    return `MP4(${Buffer.from(bytes.subarray(8, 12)).toString('latin1')})`
  }
  if (Buffer.from(bytes.subarray(0, 7)).toString('latin1') === '#EXTM3U') return 'HLS-PLAYLIST'
  const head = Buffer.from(bytes.subarray(0, 60)).toString('utf8').trim()
  return head.startsWith('{') ? `JSON: ${head.slice(0, 60)}` : `bytes[${Buffer.from(bytes.subarray(0, 8)).toString('hex')}]}`
}

interface ItemRow {
  id?: number
  filename?: string
  type?: string
  time?: number
  additional?: { thumbnail?: { unit_id?: number; cache_key?: string; sm?: string; m?: string; xl?: string } }
}

async function run(ctx: ProbeContext): Promise<string[]> {
  const lines: string[] = []
  const versions = ctx.state.apiVersions
  const itemV = versions['SYNO.Foto.Browse.Item'] ?? 7
  const timelineV = versions['SYNO.Foto.Browse.Timeline'] ?? 6
  const dlV = versions['SYNO.Foto.Download'] ?? 2
  const streamV = versions['SYNO.Foto.Streaming'] ?? 2

  // ---- samples: gateway page + a REAL mp4 video -----------------------------
  const page = await ctx.call('SYNO.Foto.Browse.Item', itemV, 'list', {
    offset: 0,
    limit: 5,
    sort_by: 'takentime',
    sort_direction: 'desc',
    additional: ['thumbnail', 'resolution', 'orientation'],
  })
  const photos = dataList(page.data) as ItemRow[]
  const photo = photos.find((r) => r.type === 'photo' && r.additional?.thumbnail?.unit_id !== undefined)
  const videoPage = await ctx.call('SYNO.Foto.Browse.Item', itemV, 'list', {
    offset: 0,
    limit: 10,
    type: 'video',
    additional: ['thumbnail'],
  })
  const video = (dataList(videoPage.data) as ItemRow[]).find(
    (r) => r.type === 'video' && (r.filename ?? '').toLowerCase().endsWith('.mp4') && r.additional?.thumbnail?.unit_id !== undefined,
  )
  if (photo) lines.push(`photo sample: id=${photo.id} filename=${photo.filename} unit_id=${photo.additional?.thumbnail?.unit_id} cache_key=${photo.additional?.thumbnail?.cache_key}`)
  if (video) lines.push(`video sample: id=${video.id} filename=${video.filename} unit_id=${video.additional?.thumbnail?.unit_id} cache_key=${video.additional?.thumbnail?.cache_key}`)

  // ---- 1a. Download with the REAL unit ids ----------------------------------
  const dl = async (label: string, params: CallParams) => {
    const res = await ctx.binary('SYNO.Foto.Download', dlV, 'download', params, 60_000)
    const disposition = res.headers['content-disposition'] ?? null
    const fn = disposition?.match(/filename="?([^";]+)"?/i)?.[1] ?? '?'
    lines.push(`Download ${label}: HTTP ${res.status} ${res.headers['content-type'] ?? '?'} ${res.bytes.length}B ${sniff(res.bytes)} filename=${fn} (${res.elapsedMs}ms)`)
    return { res, fn }
  }
  if (photo?.additional?.thumbnail?.unit_id !== undefined) {
    const { fn } = await dl('photo unit_id=[UNIT id] (mapper finding)', { unit_id: [photo.additional.thumbnail.unit_id] })
    lines.push(`  → unit_id=<unit> returns the item's OWN file: ${fn === photo.filename ? 'YES — Download keys on additional.thumbnail.unit_id ✓' : `NO (got ${fn})`}`)
  }
  if (video?.additional?.thumbnail?.unit_id !== undefined) {
    await dl('video unit_id=[UNIT id]', { unit_id: [video.additional.thumbnail.unit_id] })
    await dl('video id=<ITEM id> (wrong-space control)', { id: video.id })
  }

  // ---- 1b. Streaming with unit id + both spellings --------------------------
  if (video?.additional?.thumbnail?.unit_id !== undefined) {
    for (const quality of ['low', 'medium', 'high', 'mobile', 'original']) {
      const res = await ctx.binary('SYNO.Foto.Streaming', streamV, 'streaming', { id: video.additional.thumbnail.unit_id, quality }, 60_000)
      lines.push(
        `Streaming id=<video UNIT id> quality=${quality}: HTTP ${res.status} ${res.headers['content-type'] ?? '?'} ${res.bytes.length}B${res.truncated ? '(truncated)' : ''} ${sniff(res.bytes)} (${res.elapsedMs}ms)`,
      )
    }
    const itemId = await ctx.binary('SYNO.Foto.Streaming', streamV, 'streaming', { id: video.id, quality: 'low' }, 60_000)
    lines.push(`Streaming id=<video ITEM id> quality=low (control): HTTP ${itemId.status} ${String(itemId.bytes.length)}B ${sniff(itemId.bytes)}`)
  }

  // ---- 2. get_exif id=[array] spelling --------------------------------------
  if (photo?.id !== undefined) {
    const arr = await ctx.call('SYNO.Foto.Browse.Item', itemV, 'get_exif', { id: [photo.id] })
    const rows = dataList(arr.data) as Array<Record<string, unknown>>
    lines.push(
      `get_exif id=[array]: success=${arr.success} code=${arr.error?.code} rows=${rows.length} ` +
        `first=${JSON.stringify(rows[0] ?? null)?.slice(0, 300)}`,
    )
    ctx.fixture('item-get-exif.json', arr.data)
  }

  // ---- 3. Time-filter honor matrix (computed 2023-05 window) -----------------
  const whole = await ctx.call('SYNO.Foto.Browse.Item', itemV, 'count_with_filter', {})
  const total = (whole.data as { count?: number } | undefined)?.count ?? 0
  const cnt = await ctx.call('SYNO.Foto.Browse.Item', itemV, 'count_with_filter', { time: MAY_WINDOW })
  const mayCount = (cnt.data as { count?: number } | undefined)?.count ?? -1
  lines.push(
    `count_with_filter time=[2023-05 computed]: count=${mayCount} vs whole=${total} → ` +
      `${mayCount > 0 && mayCount < total ? 'time filter HONORED on count_with_filter ✓' : 'time filter IGNORED on count_with_filter'}`,
  )
  ctx.fixture('filter-time-window-counts.json', { window: MAY_WINDOW, whole: total, may: mayCount })

  const listed = await ctx.call('SYNO.Foto.Browse.Item', itemV, 'list_with_filter', {
    time: MAY_WINDOW,
    offset: 0,
    limit: 3,
    sort_by: 'takentime',
    sort_direction: 'desc',
    additional: ['thumbnail'],
  })
  const listedRows = dataList(listed.data) as ItemRow[]
  const inside = listedRows.filter((r) => (r.time ?? 0) >= MAY_START && (r.time ?? 0) < MAY_END).length
  lines.push(
    `list_with_filter time=[2023-05]: rows=${listedRows.length} inside-window=${inside} → ` +
      `${listedRows.length > 0 && inside === listedRows.length ? 'time filter HONORED on list_with_filter ✓' : 'time filter IGNORED (or empty window)'}`,
  )
  ctx.fixture('item-list-with-filter-time.json', listed.data)

  const tl = await ctx.call('SYNO.Foto.Browse.Timeline', timelineV, 'get_with_filter', { time: MAY_WINDOW })
  const tlEntries: Array<{ year?: number; month?: number; item_count?: number }> = []
  const section = (tl.data as { section?: Array<{ list?: unknown }> } | undefined)?.section
  for (const chunk of Array.isArray(section) ? section : []) {
    for (const e of Array.isArray(chunk.list) ? chunk.list : []) tlEntries.push(e as never)
  }
  const months = [...new Set(tlEntries.map((e) => `${e.year}-${String(e.month).padStart(2, '0')}`))]
  const tlSum = tlEntries.reduce((a, e) => a + (e.item_count ?? 0), 0)
  lines.push(
    `Timeline get_with_filter time=[2023-05]: entries=${tlEntries.length} months=[${months.join(', ')}] sum=${tlSum} → ` +
      `${months.length === 1 && months[0] === '2023-05' ? 'FILTER HONORED on Timeline ✓' : 'FILTER IGNORED on Timeline get_with_filter'}`,
  )

  const basic = await ctx.call('SYNO.Foto.Browse.Item', itemV, 'list_basic_timeline_info_with_filter', { time: MAY_WINDOW })
  const basicRows = dataList(basic.data) as Array<{ time?: number }>
  const basicInside = basicRows.filter((r) => (r.time ?? 0) >= MAY_START && (r.time ?? 0) < MAY_END).length
  lines.push(
    `list_basic_timeline_info_with_filter time=[2023-05]: rows=${basicRows.length} inside=${basicInside} → ` +
      `${basicRows.length === basicInside && basicInside > 0 ? 'FILTER HONORED' : 'FILTER IGNORED (whole library) — client-side slicing required (PRD §13 D3)'}`,
  )

  // ---- 4. D12 boundary sanity: oldest of 2023-05 (authoritative verdict
  //        lives in follow-up 2, p_d12boundary) ----------------------------------
  if (mayCount > 0 && mayCount < total) {
    const last = await ctx.call('SYNO.Foto.Browse.Item', itemV, 'list_with_filter', {
      time: MAY_WINDOW,
      offset: mayCount - 1,
      limit: 1,
      sort_by: 'takentime',
      sort_direction: 'desc',
      additional: ['thumbnail'],
    })
    const rows = dataList(last.data) as ItemRow[]
    const item = rows[0]
    if (item?.time !== undefined) {
      const d = new Date(item.time * 1000)
      const verdict =
        d.getUTCMonth() + 1 === 5
          ? d.getUTCHours() >= 16
            ? 'D12 CONFIRMED — late-evening local item lives in its wall-clock month (time = local-as-UTC)'
            : 'month OK; oldest item is early — inconclusive for the +8 boundary'
          : 'month mismatch — DSM bucketed true UTC (D12 violated)'
      lines.push(`D12 boundary sanity: oldest 2023-05 item id=${String(item.id)} time=${String(item.time)} → ${d.toISOString()} (UTC hour=${String(d.getUTCHours())}) → ${verdict}`)
      ctx.fixture('timezone-boundary-item.json', item)
    }
  } else {
    lines.push('D12 boundary probe skipped (time filter not honored or empty window — no reliable in-window fetch)')
  }

  // ---- 5. Sub-240px original: upload tiny, WAIT for READY thumbs -------------
  await probeTinyReady(ctx, lines, versions)

  return lines
}

async function probeTinyReady(ctx: ProbeContext, lines: string[], versions: Record<string, number>): Promise<void> {
  const folderV = versions['SYNO.Foto.Browse.Folder'] ?? 2
  const itemV = versions['SYNO.Foto.Browse.Item'] ?? 7
  const thumbV = versions['SYNO.Foto.Thumbnail'] ?? 2

  try {
    await ctx.client.createFolder('/home/Photos', 'zz-probe-small')
  } catch {
    lines.push('tiny workspace: already exists (tolerated)')
  }
  const tmpDir = join(import.meta.dirname, '..', '..', '..', '.fixtures', 'probe')
  mkdirSync(tmpDir, { recursive: true })
  const tinyPath = join(tmpDir, TINY_FILENAME)
  try {
    await pExecFile('magick', ['-size', '200x150', 'gradient:#3377aa-#228844', '-quality', '85', 'jpg:' + tinyPath], { timeout: 30_000 })
    const withExif = spliceExifIntoJpeg(readFileSync(tinyPath), buildExifApp1({
      make: 'SynPhoNeo Probe',
      model: 'ZZ-Probe',
      dateTimeOriginal: '2023:06:01 02:00:00',
      offsetTimeOriginal: '+08:00',
    }))
    await ctx.client.uploadFile(SMALL_FOLDER, TINY_FILENAME, new Uint8Array(withExif), TINY_MTIME)
    lines.push('tiny 200×150 image re-uploaded — polling for READY thumbnails…')
  } catch (err) {
    lines.push(`tiny image upload FAILED — ${err instanceof Error ? err.message : '?'} (sub-240 ready-state probe undetermined)`)
    return
  } finally {
    try {
      rmSync(tinyPath, { force: true })
    } catch {
      /* best effort */
    }
  }

  let tiny: { itemId: number; cacheKey: string; time: number; exif: unknown } | null = null
  for (let attempt = 1; attempt <= 24 && !tiny; attempt++) {
    await sleep(20_000)
    try {
      const folders = await ctx.call('SYNO.Foto.Browse.Folder', folderV, 'list', { id: 0, offset: 0, limit: 1000 })
      const small = (dataList(folders.data) as Array<{ id?: number; name?: string }>).find((r) => r.name === '/zz-probe-small')
      if (!small?.id) continue
      const items = await ctx.call('SYNO.Foto.Browse.Item', itemV, 'list', {
        folder_id: small.id,
        offset: 0,
        limit: 5,
        additional: ['thumbnail', 'exif'],
      })
      const found = dataList(items.data) as ItemRow[]
      if (found.length === 0) continue
      const item = found[0]!
      const th = item.additional?.thumbnail
      const ready = th?.sm === 'ready' && th?.m === 'ready' && th?.xl === 'ready'
      lines.push(`  poll ${attempt}: item id=${String(item.id)} sm=${String(th?.sm)} m=${String(th?.m)} xl=${String(th?.xl)} time=${String(item.time)}`)
      if (ready) {
        tiny = { itemId: item.id ?? 0, cacheKey: th?.cache_key ?? '', time: item.time ?? 0, exif: (item.additional as { exif?: unknown } | undefined)?.exif ?? null }
      }
    } catch {
      /* transient — keep polling */
    }
  }

  if (!tiny) {
    lines.push('sub-240px READY-state probe: thumbnails not ready within ~8 min — recorded as undetermined (re-run later)')
    return
  }

  ctx.state.tiny = { itemId: tiny.itemId, cacheKey: tiny.cacheKey }
  for (const size of ['sm', 'm', 'xl']) {
    const res = await ctx.binary('SYNO.Foto.Thumbnail', thumbV, 'get', {
      id: tiny.itemId,
      cache_key: tiny.cacheKey,
      type: 'unit',
      size,
    })
    lines.push(`Thumbnail SUB-240px original (READY) size=${size}: HTTP ${res.status} ${res.headers['content-type'] ?? '?'} ${res.bytes.length}B ${sniff(res.bytes)}`)
  }
  const timeMonth = new Date(tiny.time * 1000)
  const transient = tiny.time < 200_000_000 // ÷1000 transient lands in 1970s
  lines.push(
    `EXIF-offset item (READY pass): time=${String(tiny.time)} → ${timeMonth.toISOString()} ` +
      `(UTC month=${String(timeMonth.getUTCMonth() + 1)}) — ${transient ? 'STILL the ÷1000 index transient; offset verdict only after the metadata pass corrects it' : `month ${timeMonth.getUTCMonth() + 1 === 5 ? 'MAY ⇒ EXIF offset HONORED' : timeMonth.getUTCMonth() + 1 === 6 ? 'JUNE ⇒ EXIF offset IGNORED' : 'unexpected'}`}`,
  )
  lines.push(`  additional.exif: ${JSON.stringify(tiny.exif)?.slice(0, 300)}`)
  ctx.fixture('thumbnail-tiny-240.json', await tinyMatrix(ctx, thumbV, tiny))
  ctx.fixture('timezone-offset-item.json', { time: tiny.time, exif: tiny.exif })
}

async function tinyMatrix(ctx: ProbeContext, thumbV: number, tiny: { itemId: number; cacheKey: string }): Promise<unknown> {
  const rows: unknown[] = []
  for (const size of ['sm', 'm', 'xl']) {
    const res = await ctx.binary('SYNO.Foto.Thumbnail', thumbV, 'get', { id: tiny.itemId, cache_key: tiny.cacheKey, type: 'unit', size })
    rows.push({ size, status: res.status, contentType: res.headers['content-type'] ?? null, bytes: res.bytes.length, ms: res.elapsedMs })
  }
  return rows
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export const followUpProbe: ProbeModule = { name: 'followup', run }
