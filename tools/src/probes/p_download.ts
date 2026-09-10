/**
 * Probes: Download download (research #24) — is cache_key required? binary
 * original for photo AND video (the /api/original route evidence).
 */

import type { CallParams, ProbeContext, ProbeModule } from './types.js'

function sniff(bytes: Uint8Array): string {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8) return 'JPEG'
  if (Buffer.from(bytes.subarray(4, 8)).toString('latin1') === 'ftyp') return 'MP4'
  const head = Buffer.from(bytes.subarray(0, 60)).toString('utf8').trim()
  return head.startsWith('{') ? `JSON: ${head.slice(0, 60)}` : `bytes[${Buffer.from(bytes.subarray(0, 8)).toString('hex')}]`
}

async function run(ctx: ProbeContext): Promise<string[]> {
  const lines: string[] = []
  const dlV = ctx.state.apiVersions['SYNO.Foto.Download'] ?? 2
  const photo = ctx.state.samplePhoto
  const video = ctx.state.sampleVideo
  if (!photo) {
    lines.push('no sample photo — download probe skipped')
    return lines
  }

  const rows: unknown[] = []
  const run2 = async (label: string, params: CallParams) => {
    const res = await ctx.binary('SYNO.Foto.Download', dlV, 'download', params, 60_000)
    const row = {
      case: label,
      status: res.status,
      contentType: res.headers['content-type'] ?? null,
      disposition: res.headers['content-disposition'] ?? null,
      bytes: res.bytes.length,
      sniff: sniff(res.bytes),
      ms: res.elapsedMs,
    }
    rows.push(row)
    lines.push(`Download ${label}: HTTP ${res.status} ${row.contentType} ${String(row.bytes)}B ${row.sniff} (${res.elapsedMs}ms)${row.disposition ? ` disposition=${String(row.disposition).slice(0, 60)}` : ''}`)
    return res
  }

  // Photo original — with and without cache_key (required?).
  await run2('photo unit_id=[id] + cache_key', { unit_id: [photo.id], cache_key: photo.cacheKey })
  await run2('photo unit_id=[id] NO cache_key', { unit_id: [photo.id] })
  await run2('photo bogus id', { unit_id: [999999999], cache_key: 'x' })

  if (video) {
    // D24: Download keys on the THUMB unit_id space. The original run passed
    // the video's ITEM id here (wrong space → "a DIFFERENT file", the exact
    // D24 trap that made the recorded video row MISLEADING — see library/
    // gateway-media-proxy.md). With the real additional.thumbnail.unit_id
    // (p_items now carries it) the row returns the video's own MP4.
    if (video.unitId !== undefined) {
      await run2('video unit_id=[thumb unit_id] + cache_key', { unit_id: [video.unitId], cache_key: video.cacheKey })
      await run2('video unit_id=[thumb unit_id] NO cache_key', { unit_id: [video.unitId] })
      await run2('video ITEM id in unit_id space (D24 trap, kept as evidence)', { unit_id: [video.id], cache_key: video.cacheKey })
    } else {
      // Legacy fallback if item rows ever stop carrying unit_id.
      await run2('video unit_id=[id] + cache_key (ITEM id — D24 trap)', { unit_id: [video.id], cache_key: video.cacheKey })
    }
  }
  ctx.fixture('download-matrix.json', rows)
  return lines
}

export const downloadProbe: ProbeModule = { name: 'download', run }
