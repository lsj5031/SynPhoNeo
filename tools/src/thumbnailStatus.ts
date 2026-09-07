/**
 * Thumbnail-readiness monitor — reports the NAS background-indexing state for
 * the seeded library.
 *
 *   node dist/thumbnailStatus.js [--watch <seconds>]
 *
 * Candidate check (architecture §6): `SYNO.Foto.Browse.Unit
 * get_thumbnail_status` (id = folder id; pending thumbnail queue count).
 * This is a candidate, not a settled mapping — the method/version/param
 * spelling is finalized by the M0 probe kit into API_MAP.md. The monitor
 * therefore tries the most likely shapes and reports honestly when none work.
 */

import { loadNasConfig } from './config.js'
import { NasClient, NasError } from './nasClient.js'

interface Parsed {
  raw: string
  pending: number | null
  ready: boolean
  /** True when the response parsed but has no per-folder rows yet. */
  noRows: boolean
}

function interpret(data: unknown): Parsed {
  const raw = JSON.stringify(data)
  // Known shape on this DSM build: {"list":[{...per-folder rows...}]} — an
  // empty list means the Photos indexer has not reported any folder yet.
  if (data && typeof data === 'object' && 'list' in (data as Record<string, unknown>)) {
    const list = (data as { list: unknown }).list
    if (Array.isArray(list) && list.length === 0) {
      return { raw, pending: null, ready: false, noRows: true }
    }
    let pending = 0
    let sawNumber = false
    if (Array.isArray(list)) {
      for (const row of list) {
        for (const value of Object.values(row as Record<string, unknown>)) {
          if (typeof value === 'number') {
            pending += value
            sawNumber = true
          }
        }
      }
    }
    return { raw, pending: sawNumber ? pending : null, ready: false, noRows: false }
  }
  let pending: number | null = null
  if (data && typeof data === 'object') {
    for (const value of Object.values(data as Record<string, unknown>)) {
      if (typeof value === 'number') pending = pending === null ? value : pending + value
    }
  }
  return { raw, pending, ready: pending === 0, noRows: false }
}

async function probeOnce(client: NasClient): Promise<void> {
  // 1) exact version of Browse.Unit on this NAS (read-only Info query)
  let version = 1
  try {
    const info = (await client.apiInfo('SYNO.Foto.Browse.Unit')) as Record<string, unknown>
    const unit = (info?.['SYNO.Foto.Browse.Unit'] ?? null) as { maxVersion?: number } | null
    if (unit && typeof unit.maxVersion === 'number') version = unit.maxVersion
    console.log(`SYNO.Foto.Browse.Unit maxVersion: ${unit?.maxVersion ?? 'unknown (using 1)'}`)
  } catch (err) {
    console.log(`API.Info query failed: ${err instanceof Error ? err.message : err} — using version 1`)
  }

  // 2) try folder id 0, then the ids of listed photo folders
  const candidates: Array<number | null> = [0, null]
  for (const id of candidates) {
    try {
      let folderId = id
      if (folderId === null) {
        const folders = (await client.listPhotoFolders()) as { list?: Array<{ id?: number }> }
        const ids = (folders?.list ?? []).map((f) => f.id).filter((v): v is number => typeof v === 'number')
        if (ids.length === 0) {
          console.log('no photo folders found (library may still be empty to Foto APIs)')
          return
        }
        folderId = ids[0]!
        console.log(`trying first photo folder id: ${folderId}`)
      }
      const data = await client.getThumbnailStatus(version, folderId)
      const parsed = interpret(data)
      console.log(`get_thumbnail_status(id=${folderId}, v${version}) → ${parsed.raw}`)
      if (parsed.noRows) {
        console.log(
          'INDEXING NOT REPORTED YET: the status list is empty — the Photos ' +
            'indexer has not produced folder rows (still scanning, or folder ' +
            'ids differ). Re-run later; API_MAP.md finalizes the shape.',
        )
      } else if (parsed.pending !== null) {
        console.log(
          parsed.ready
            ? 'READY: no pending thumbnails — PERF validation may proceed.'
            : `INDEXING: ${parsed.pending} thumbnails pending (hours for 20k items — check again later).`,
        )
      }
      return
    } catch (err) {
      const detail = err instanceof NasError ? `code ${err.code}` : err instanceof Error ? err.message : String(err)
      console.log(`get_thumbnail_status attempt failed: ${detail} — trying next candidate`)
    }
  }
  console.log('get_thumbnail_status: no working shape found — probe kit (m0-probe-kit) finalizes the readiness check in API_MAP.md.')
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2)
  let watchSeconds = 0
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--watch') watchSeconds = Number(argv[++i])
    else throw new Error(`unknown option: ${argv[i]}`)
  }

  const config = loadNasConfig()
  const client = new NasClient(config)
  await client.login()
  try {
    await probeOnce(client)
    // Watch mode re-probes gently (≥60 s spacing — NAS discipline).
    for (let waited = 0; watchSeconds > 0 && waited < watchSeconds; waited += 60) {
      await new Promise((r) => setTimeout(r, 60_000))
      console.log(`--- re-probe after ${waited + 60}s ---`)
      await probeOnce(client)
    }
  } finally {
    await client.logout()
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
