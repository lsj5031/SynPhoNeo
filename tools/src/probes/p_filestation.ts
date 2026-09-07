/**
 * Probes: FileStation surface — Info getinfo (103 re-confirm), List
 * list_share (isolation evidence), and the mission-sanctioned writes:
 *   - CreateFolder `/home/Photos/zz-probe-empty` (the PERSISTENT empty-folder
 *     UI fixture, kept for validators)
 *   - CreateFolder `/home/Photos/zz-probe-small` + ONE 200×150 JPEG upload
 *     (sub-240px-original thumbnail edge case + EXIF-timezone probe),
 *     fully cleaned up afterwards (exact-path FileStation.Delete).
 *
 * Paths are `/home/Photos` (D18: the Photos-indexed root; the library was
 * relocated here 2026-09-08 — the probe must not recreate the old /home/Photo).
 * The empty-folder fixture zz-probe-empty may already exist post-relocation —
 * a create error for it is tolerated as "already there".
 *
 * The tiny image is crafted: DateTimeOriginal=2023:06:01 02:00:00 with
 * OffsetTimeOriginal=+08:00 →
 *   - if DSM honors the offset: `time` ≈ 2023-05-31 18:00 UTC-encoded → MAY bucket
 *   - if ignored:               `time` ≈ 2023-06-01 02:00 UTC-encoded → JUNE bucket
 * which also discriminates the 23:30-local month-bucket rule (research #27/#28).
 */

import { execFile } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { ProbeContext, ProbeModule } from './types.js'
import { dataList } from './types.js'
import { assertTestHomePath } from '../upload/paths.js'
import { buildExifApp1, readExifTags, spliceExifIntoJpeg } from '../fixtures/exif.js'
import { NasError } from '../nasClient.js'

const pExecFile = promisify(execFile)

const SMALL_FOLDER = '/home/Photos/zz-probe-small'
const TINY_FILENAME = 'ZZ_probe_tiny_20230601_020000.jpg'
/** 2023-06-01T02:00:00 local(+08) — epoch used as the file mtime. */
const TINY_MTIME = Math.floor(Date.UTC(2023, 5, 1, 2, 0, 0) / 1000)

async function run(ctx: ProbeContext): Promise<string[]> {
  const lines: string[] = []

  // 1. Info getinfo → 103 (not enabled/privileged on this account).
  try {
    const info = await ctx.call('SYNO.FileStation.Info', 2, 'getinfo', {})
    lines.push(`FileStation.Info getinfo: success=${info.success} code=${info.error?.code} (unexpected success — data=${JSON.stringify(info.data)?.slice(0, 120)})`)
    ctx.fixture('filestation-info-getinfo.json', info.data ?? info.error)
  } catch (err) {
    const code = err instanceof NasError ? err.code : undefined
    lines.push(`FileStation.Info getinfo: error code=${code ?? '?'} (103 = not privileged — uploader must use Upload directly)`)
    ctx.fixture('filestation-info-getinfo.json', { success: false, error: { code: code ?? -1 } })
  }

  // 2. list_share → only /home visible (isolation evidence).
  //    NOTE: list_share returns its rows under `shares` (not `list`).
  const shares = await ctx.call('SYNO.FileStation.List', 2, 'list_share', {})
  const shareRows = dataList((shares.data as Record<string, unknown> | undefined)?.shares).map(
    (s) => (s as { name?: string }).name,
  )
  lines.push(`FileStation.List list_share: shares=[${shareRows.join(', ')}] — test account confined to its home`)
  ctx.fixture('filestation-list-share.json', shares.data)

  // 3. CreateFolder probes (the ONLY sanctioned write besides Upload).
  try {
    const created = await ctx.client.createFolder('/home/Photos', 'zz-probe-empty')
    lines.push(`FileStation.CreateFolder create /home/Photos/zz-probe-empty: OK → ${created.join(',')} (kept as the empty-folder UI fixture)`)
  } catch (err) {
    // Post-relocation the fixture already exists at the new root — tolerate that.
    const code = err instanceof NasError ? err.code : undefined
    lines.push(`FileStation.CreateFolder zz-probe-empty: not created (code ${code ?? '?'}) — pre-existing fixture at /home/Photos/zz-probe-empty is expected`)
  }
  try {
    await ctx.client.createFolder('/home/Photos', 'zz-probe-small')
    lines.push('FileStation.CreateFolder create /home/Photos/zz-probe-small: OK (probe workspace, deleted at end of run)')
  } catch (err) {
    lines.push(`FileStation.CreateFolder zz-probe-small: FAILED — ${err instanceof Error ? err.message : '?'}`)
    return lines
  }

  // 4. Render the 200×150 probe JPEG (magick gradient + spliced EXIF with
  //    DateTimeOriginal AND OffsetTimeOriginal — ImageMagick can't write EXIF
  //    from scratch, same as the generator).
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
    const tags = readExifTags(withExif)
    const wroteOffset = [...tags.entries()].some(([t]) => t === 0x9010)
    await ctx.client.uploadFile(SMALL_FOLDER, TINY_FILENAME, new Uint8Array(withExif), TINY_MTIME)
    lines.push(
      `tiny 200×150 probe image uploaded (DateTimeOriginal=2023-06-01 02:00:00, OffsetTimeOriginal=+08:00 spliced=${wroteOffset}, mtime=${TINY_MTIME}) — waiting for the Photos indexer…`,
    )
  } catch (err) {
    lines.push(`tiny probe image upload FAILED — ${err instanceof Error ? err.message : '?'} (sub-240px + timezone probes will be recorded as undetermined)`)
    return lines
  } finally {
    try {
      rmSync(tinyPath, { force: true })
    } catch {
      /* temp file cleanup best-effort */
    }
  }

  // 5. Poll the indexer for the new folder/item (bounded ~6 min).
  const folderV = ctx.state.apiVersions['SYNO.Foto.Browse.Folder'] ?? 2
  const itemV = ctx.state.apiVersions['SYNO.Foto.Browse.Item'] ?? 7
  for (let attempt = 1; attempt <= 18; attempt++) {
    await sleep(20_000)
    try {
      const folders = await ctx.call('SYNO.Foto.Browse.Folder', folderV, 'list', { id: 0, offset: 0, limit: 1000 })
      const rows = dataList(folders.data) as Array<{ id?: number; name?: string }>
      const small = rows.find((r) => r.name === '/zz-probe-small')
      if (!small?.id) continue
      const items = await ctx.call('SYNO.Foto.Browse.Item', itemV, 'list', {
        folder_id: small.id,
        offset: 0,
        limit: 5,
        additional: ['thumbnail', 'exif', 'resolution'],
      })
      const found = dataList(items.data) as Array<Record<string, unknown>>
      if (found.length === 0) continue
      const item = found[0]!
      const thumb = (item.additional as { thumbnail?: { cache_key?: string } } | undefined)?.thumbnail
      ctx.state.tiny = { itemId: Number(item.id), cacheKey: thumb?.cache_key, folderId: small.id }
      lines.push(
        `indexer picked up the probe image after ~${attempt * 20}s: id=${String(item.id)} time=${String(item.time)} ` +
          `(${new Date(Number(item.time) * 1000).toISOString()} UTC-decoded) cache_key=${String(thumb?.cache_key)}`,
      )
      lines.push(
        `  → time ${Number(item.time) * 1000 === TINY_MTIME * 1000 ? 'equals file mtime' : ''}; ` +
          `UTC-decoded month = ${new Date(Number(item.time) * 1000).getUTCMonth() + 1} (May ⇒ EXIF offset honored; June ⇒ ignored)`,
      )
      ctx.fixture('item-probe-tiny.json', found[0])
      return lines
    } catch {
      // transient — keep polling
    }
  }
  lines.push('indexer did NOT surface the probe image within ~6 min — sub-240px/thumbnail-generating/timezone-offset probes recorded as PENDING (re-run later)')
  return lines
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** Cleanup entry point for the runner: removes the probe workspace. */
export async function cleanupProbeWorkspace(ctx: ProbeContext): Promise<string[]> {
  const lines: string[] = []
  try {
    assertTestHomePath(`${SMALL_FOLDER}/${TINY_FILENAME}`)
    await ctx.client.deletePathExact(`${SMALL_FOLDER}/${TINY_FILENAME}`)
    await ctx.client.deletePathExact(SMALL_FOLDER)
    lines.push('cleanup: zz-probe-small + probe image deleted (exact-path FileStation.Delete)')
  } catch (err) {
    lines.push(`cleanup FAILED — ${err instanceof Error ? err.message : '?'} (zz-probe-small may remain on the test home)`)
  }
  return lines
}

export const fileStationProbe: ProbeModule = { name: 'filestation', run }
