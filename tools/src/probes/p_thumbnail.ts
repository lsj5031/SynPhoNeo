/**
 * Probes: Thumbnail get (PRD #9, research #21/#22/#23) — _sid-in-URL pattern,
 * ready/sm/m/xl behavior + Cache-Control headers, stale cache_key, bad id,
 * and (via the uploaded tiny image) the sub-240px-original + generating edge
 * cases.
 */

import type { ProbeContext, ProbeModule } from './types.js'

function sniff(bytes: Uint8Array): string {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8) return 'JPEG'
  if (bytes.length >= 12 && Buffer.from(bytes.subarray(4, 8)).toString('latin1') === 'ftyp') return 'MP4'
  if (bytes.length >= 8 && Buffer.from(bytes.subarray(0, 8)).toString('latin1') === '\x89PNG\r\n\x1a\n') return 'PNG'
  const head = Buffer.from(bytes.subarray(0, 60)).toString('utf8').trim()
  return head.startsWith('{') ? `JSON: ${head.slice(0, 60)}` : `bytes[${Buffer.from(bytes.subarray(0, 8)).toString('hex')}]`
}

async function run(ctx: ProbeContext): Promise<string[]> {
  const lines: string[] = []
  const thumbV = ctx.state.apiVersions['SYNO.Foto.Thumbnail'] ?? 2
  const photo = ctx.state.samplePhoto
  if (!photo) {
    lines.push('no sample photo available — thumbnail probe skipped')
    return lines
  }

  const cases: Array<{ label: string; id: number | string; cacheKey: string; size: string }> = [
    { label: 'ready sm (gateway pattern: _sid in URL)', id: photo.id, cacheKey: photo.cacheKey, size: 'sm' },
    { label: 'ready m', id: photo.id, cacheKey: photo.cacheKey, size: 'm' },
    { label: 'ready xl', id: photo.id, cacheKey: photo.cacheKey, size: 'xl' },
    { label: 'STALE cache_key ({id}_999999999)', id: photo.id, cacheKey: `${photo.id}_999999999`, size: 'sm' },
    { label: 'bad id (999999999)', id: 999999999, cacheKey: '999999999_123', size: 'sm' },
  ]
  const matrix: unknown[] = []
  for (const c of cases) {
    const res = await ctx.binary('SYNO.Foto.Thumbnail', thumbV, 'get', {
      id: c.id,
      cache_key: c.cacheKey,
      type: 'unit',
      size: c.size,
    })
    const row = {
      case: c.label,
      status: res.status,
      contentType: res.headers['content-type'] ?? null,
      cacheControl: res.headers['cache-control'] ?? null,
      bytes: res.bytes.length,
      sniff: sniff(res.bytes),
      ms: res.elapsedMs,
    }
    matrix.push(row)
    lines.push(`Thumbnail get ${c.label} size=${c.size}: HTTP ${res.status} ${row.contentType} ${String(row.bytes)}B ${row.sniff} (${res.elapsedMs}ms)`)
    if (res.headers['cache-control']) lines.push(`  Cache-Control: ${res.headers['cache-control']}`)
  }
  ctx.fixture('thumbnail-get-matrix.json', matrix)

  // tiny probe image (sub-240 original): statuses + thumb sizes per readiness.
  if (ctx.state.tiny) {
    const tiny = ctx.state.tiny
    const tinyMatrix: unknown[] = []
    for (const size of ['sm', 'm', 'xl']) {
      const res = await ctx.binary('SYNO.Foto.Thumbnail', thumbV, 'get', {
        id: tiny.itemId,
        cache_key: tiny.cacheKey ?? `${tiny.itemId}_0`,
        type: 'unit',
        size,
      })
      const row = { size, status: res.status, contentType: res.headers['content-type'] ?? null, bytes: res.bytes.length, sniff: sniff(res.bytes), ms: res.elapsedMs }
      tinyMatrix.push(row)
      lines.push(`Thumbnail get SUB-240px original (200×150) size=${size}: HTTP ${res.status} ${row.contentType} ${String(row.bytes)}B ${row.sniff}`)
    }
    ctx.fixture('thumbnail-tiny-240.json', tinyMatrix)
  } else {
    lines.push('sub-240px original probe: PENDING (probe image not indexed yet — re-run)')
  }
  return lines
}

export const thumbnailProbe: ProbeModule = { name: 'thumbnail', run }
