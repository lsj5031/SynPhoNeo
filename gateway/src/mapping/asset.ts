import type { Asset, AssetType, Space } from '../dto.js'

/**
 * Official Browse.Item / Search.Search row → Asset (API_MAP §5).
 * The DTO boundary strips everything else — filesize, indexed_time,
 * owner_user_id and the raw `additional` blob never cross it (VAL-GW-002;
 * D30 is the one deliberate exception: `filename` passes through as a
 * display string because PRD §7.8 requires the filename in `<img alt>`).
 * D25: rows carry no rating and none is ever synthesized. D28: `time` passes
 * through as-is (fresh-upload ÷1000 transient is the NAS's honest state).
 */

export interface AssetSideEntry {
  /**
   * The NAS space the row was observed in (audit issue 3): shared ids come
   * from SYNO.FotoTeam.* and personal ids from SYNO.Foto.* — equal numbers are
   * DIFFERENT photos. The media routes resolve their API prefix from this and
   * the side cache is keyed by it, so ids never cross spaces.
   */
  space: Space
  /** `additional.thumbnail.unit_id` — the Download/Streaming id space (D24). */
  unitId: number
  cacheKey: string
  thumb: { sm: boolean; m: boolean; xl: boolean }
}

/** Extra gateway-side data derived from a row, kept OUT of the DTO (D24). */
export interface MappedAsset {
  asset: Asset
  side?: AssetSideEntry
}

interface OfficialRow {
  id?: unknown
  filename?: unknown
  type?: unknown
  time?: unknown
  folder_id?: unknown
  additional?: {
    thumbnail?: {
      cache_key?: unknown
      unit_id?: unknown
      sm?: unknown
      m?: unknown
      xl?: unknown
    }
    resolution?: { width?: unknown; height?: unknown }
    orientation?: unknown
    video_meta?: { duration?: unknown }
  } | null
}

const THUMB_READY = 'ready'

function readiness(status: unknown): boolean {
  return status === THUMB_READY
}

function optionalNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

export function mapAssetRow(row: unknown, space: Space): MappedAsset {
  const source = (row ?? {}) as OfficialRow
  const thumbnail = source.additional?.thumbnail
  const cacheKey = typeof thumbnail?.cache_key === 'string' ? thumbnail.cache_key : ''
  const thumb = {
    sm: readiness(thumbnail?.sm),
    m: readiness(thumbnail?.m),
    xl: readiness(thumbnail?.xl),
  }
  const type: AssetType =
    source.type === 'video' || source.type === 'live' ? source.type : 'photo'
  const durationMs = optionalNumber(source.additional?.video_meta?.duration)

  const asset: Asset = {
    id: typeof source.id === 'number' ? source.id : Number.NaN,
    // D30: filename crosses the boundary as a display-only string (PRD §7.8).
    filename: typeof source.filename === 'string' ? source.filename : '',
    type,
    takenAt: typeof source.time === 'number' ? source.time : Number.NaN,
    folderId: typeof source.folder_id === 'number' ? source.folder_id : Number.NaN,
    cacheKey,
    thumb,
    ...(optionalNumber(source.additional?.resolution?.width) !== undefined
      ? { width: optionalNumber(source.additional?.resolution?.width) }
      : {}),
    ...(optionalNumber(source.additional?.resolution?.height) !== undefined
      ? { height: optionalNumber(source.additional?.resolution?.height) }
      : {}),
    ...(optionalNumber(source.additional?.orientation) !== undefined
      ? { orientation: optionalNumber(source.additional?.orientation) }
      : {}),
    ...(durationMs !== undefined ? { duration: Math.round(durationMs / 1000) } : {}),
  }
  // D25: `rating` is never present on list/get rows — rating stays filter/count-only.

  const unitId = optionalNumber(thumbnail?.unit_id)
  const side: AssetSideEntry | undefined =
    unitId !== undefined ? { space, unitId, cacheKey, thumb } : undefined
  return { asset, ...(side !== undefined ? { side } : {}) }
}
