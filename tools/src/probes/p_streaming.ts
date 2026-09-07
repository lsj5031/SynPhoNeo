/**
 * Probes: Streaming quality matrix (research #25/#26) — every quality against
 * one seeded video item: HTTP status, content type, body sniff (binary MP4 vs
 * JSON error), timing. The official-web-player network trace is captured
 * separately (see API_MAP.md §streaming) or via agent-browser.
 */

import type { ProbeContext, ProbeModule } from './types.js'

function sniff(bytes: Uint8Array): string {
  if (bytes.length >= 12 && Buffer.from(bytes.subarray(4, 8)).toString('latin1') === 'ftyp') {
    return `MP4(${Buffer.from(bytes.subarray(8, 12)).toString('latin1')})`
  }
  if (bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return 'MATROSKA/WEBM'
  if (Buffer.from(bytes.subarray(0, 7)).toString('latin1') === '#EXTM3U') return 'HLS-PLAYLIST'
  const head = Buffer.from(bytes.subarray(0, 80)).toString('utf8').trim()
  if (head.startsWith('{')) return `JSON: ${head.slice(0, 80)}`
  return `bytes[${Buffer.from(bytes.subarray(0, 8)).toString('hex')}]`
}

async function run(ctx: ProbeContext): Promise<string[]> {
  const lines: string[] = []
  const streamV = ctx.state.apiVersions['SYNO.Foto.Streaming'] ?? 2
  const video = ctx.state.sampleVideo
  if (!video) {
    lines.push('no sample video — streaming probe skipped')
    return lines
  }

  const rows: unknown[] = []
  for (const quality of ['low', 'medium', 'high', 'original', 'mobile']) {
    const res = await ctx.binary('SYNO.Foto.Streaming', streamV, 'streaming', { id: video.id, quality }, 60_000)
    const row = {
      quality,
      status: res.status,
      contentType: res.headers['content-type'] ?? null,
      bytes: res.bytes.length,
      truncated: res.truncated,
      sniff: sniff(res.bytes),
      ms: res.elapsedMs,
    }
    rows.push(row)
    lines.push(`Streaming id=<video> quality=${quality}: HTTP ${res.status} ${row.contentType} ${String(row.bytes)}B${row.truncated ? '(truncated)' : ''} ${row.sniff} (${res.elapsedMs}ms)`)
  }
  ctx.fixture('streaming-quality-matrix.json', rows)

  // Param spelling: scalar id (N4S4) — if all qualities failed with an error
  // envelope, retry once with id=[array] spelling for the record.
  const allJson = rows.every((r) => String((r as { sniff: string }).sniff).startsWith('JSON') || (r as { status: number }).status >= 400)
  if (allJson) {
    const res = await ctx.binary('SYNO.Foto.Streaming', streamV, 'streaming', { id: [video.id], quality: 'low' }, 60_000)
    lines.push(`retry with id=[array] quality=low: HTTP ${res.status} ${String(res.bytes.length)}B ${sniff(res.bytes)}`)
    rows.push({ quality: 'low (id=[array] spelling)', status: res.status, contentType: res.headers['content-type'] ?? null, bytes: res.bytes.length, sniff: sniff(res.bytes), ms: res.elapsedMs })
    ctx.fixture('streaming-quality-matrix.json', rows)
  }
  return lines
}

export const streamingProbe: ProbeModule = { name: 'streaming', run }
