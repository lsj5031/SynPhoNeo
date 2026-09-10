/**
 * Probe-kit types: the context every probe module receives and the shared
 * state probes hand to each other (facet ids, sample items, …).
 *
 * Probes are read-only against the NAS except the two mission-sanctioned
 * FileStation writes (CreateFolder empty-folder fixture + one probe image
 * upload, both cleaned up or documented). See p_filestation.ts.
 */

import type { NasClient } from '../nasClient.js'
import type { NasToolConfig } from '../config.js'

/** Parameters exactly as sent (post-encoding, WITHOUT `_sid` — never recorded). */
export type CallParams = Record<string, string | number | boolean | object | null | undefined>

export interface RecordedCall {
  probe: string
  api: string
  version: number
  method: string
  params: Record<string, string>
  elapsedMs: number
  success: boolean
  code?: number
}

/** The parsed standard DSM envelope. */
export interface Envelope {
  success: boolean
  data?: unknown
  error?: { code: number }
}

export interface TimeBucket {
  year: number
  month: number
  start_time: number
  end_time: number
}

/** Values earlier probes measured and later probes need. */
export interface ProbeState {
  /** API → maxVersion from SYNO.API.Info (probe 1). */
  apiVersions: Record<string, number>
  /** Facet ids from Search.Filter list (probe 2). */
  cameraId?: number
  lensId?: number
  personId?: number
  tagId?: number
  timeBuckets: TimeBucket[]
  /** Folder tree (probe: folderMeta). */
  parentFolderId?: number
  childFolderIds: number[]
  /** Albums on the account (manual fixture may be pending). */
  albums: Array<{ id: number; name: string }>
  /** Sample items for media probes. unitId = additional.thumbnail.unit_id —
   *  the Download/Streaming id space (D24), NOT the item id. */
  samplePhoto?: { id: number; unitId?: number; cacheKey: string; time: number }
  sampleVideo?: { id: number; unitId?: number; cacheKey: string; time: number }
  /** The one uploaded probe image (sub-240px + EXIF-timezone), once indexed. */
  tiny?: { itemId: number; cacheKey?: string; folderId?: number }
}

export interface ProbeContext {
  probeName: string
  client: NasClient
  config: NasToolConfig
  /** Live secret values (sid/did/password/TOTP) scrubbed from every write. */
  secrets: string[]
  /** Runs one raw API call, records it (sanitized) into the session log. */
  call(api: string, version: number, method: string, params?: CallParams, timeoutMs?: number): Promise<Envelope>
  /** Runs one binary call (Thumbnail/Download/Streaming) and records metadata. */
  binary(
    api: string,
    version: number,
    method: string,
    params?: CallParams,
    timeoutMs?: number,
  ): Promise<{ status: number; headers: Record<string, string>; bytes: Uint8Array; truncated: boolean; elapsedMs: number }>
  /** Writes a sanitized JSON fixture into gateway/test/fixtures/. */
  fixture(name: string, data: unknown): void
  state: ProbeState
}

export interface ProbeResult {
  name: string
  /** Human-readable measurement lines — the raw material for API_MAP.md. */
  summary: string[]
  calls: RecordedCall[]
}

export type ProbeModule = {
  name: string
  run: (ctx: ProbeContext) => Promise<string[]>
}

/** Median of a numeric sample (PRD #10 asks for p50). */
export function median(values: number[]): number {
  if (values.length === 0) return Number.NaN
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? Math.round((sorted[mid - 1]! + sorted[mid]!) / 2) : sorted[mid]!
}

export function firstOf<T>(data: unknown, key: string): T | undefined {
  if (data && typeof data === 'object' && key in data) {
    return (data as Record<string, unknown>)[key] as T
  }
  return undefined
}

/** Extracts `data.list` array from an envelope, or []. */
export function dataList(data: unknown): unknown[] {
  const list = firstOf<unknown[]>(data, 'list')
  return Array.isArray(list) ? list : []
}
