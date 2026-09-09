/**
 * PRD §8.3 DTO — the ONLY shapes the frontend knows (architecture invariant 2).
 * Mirrors web/src/api/types.ts; the gateway is the single place where official
 * NAS JSON is translated into these (mappers follow API_MAP, never assumptions).
 */

export type Space = 'personal' | 'shared'

export type AssetType = 'photo' | 'video' | 'live'

export interface Asset {
  id: number
  type: AssetType
  /** D30: display filename (PRD §7.8 `<img alt>` 用文件名). Sanitized string only —
   * the other raw row fields (filesize/indexed_time/owner_user_id) stay stripped. */
  filename: string
  /** Seconds. Local-time-encoded-as-UTC — display via UTC methods only (PRD §8.4, D12). */
  takenAt: number
  folderId: number
  cacheKey: string
  /** Thumbnail readiness per size; not-ready sizes must not be requested (PRD §6.6). */
  thumb: { sm: boolean; m: boolean; xl: boolean }
  width?: number
  height?: number
  orientation?: number
  /** D25: list/get rows carry NO rating on this build — never populated, filter/count-only. */
  rating?: number
  /** Videos only, seconds (official video_meta.duration is MILLISECONDS). */
  duration?: number
}

export interface Bucket {
  year: number
  month: number
  count: number
}

export interface Facets {
  person: { id: number; name: string; count: number; coverId?: number }[]
  camera: { id: number; name: string }[]
  lens: { id: number; name: string }[]
  tag: { id: number; name: string }[]
  // D31: the album dimension is HIDDEN — this DSM build silently ignores
  // album_id on every with_filter API and has no album-items method, so the
  // gateway omits the key (VAL-FLT-002 hides the button). Shape kept for the
  // documented re-enable path (PRD §13 D31).
  album?: { id: number; name: string; coverId?: number; coverCacheKey?: string; count?: number }[]
  /** Folder dimension (VAL-FLT-016): root folder list (year folders) from Folder list id=0. */
  folder?: { id: number; name: string }[]
  hasRating: boolean
}

export interface Filter {
  space: Space
  /** Seconds (UTC-encoded, §8.4). `to` is normalized to end-of-day 23:59:59 per D23. */
  from?: number
  to?: number
  folderId?: number
  includeSub?: boolean
  albumIds: number[]
  personIds: number[]
  cameraIds: number[]
  lensIds: number[]
  tagIds: number[]
  /** D25: 0 = 未评分 (unrated), 1..5 = star ratings. */
  ratings: number[]
  itemType?: 'photo' | 'video'
  /** Non-empty keyword mode: other conditions are ignored (PRD §8.3 D3, P0). */
  q?: string
}

export interface Page {
  offset: number
  items: Asset[]
}

/**
 * Folder node (GET /api/folders → folder nodes). `name` is the leaf display
 * segment (official Folder rows carry the full path as name, "/2017" — the
 * mapper derives the leaf); `parentId` is null for the virtual root listing.
 */
export interface FolderNode {
  id: number
  name: string
  parentId: number | null
}

/**
 * EXIF map (GET /api/exif/:id): raw EXIF tag name → display string
 * (e.g. "Model" → "ILCE-7M4", "Date and Time (original)" → "2026:08:28 23:37:34").
 */
export type ExifMap = Record<string, string>
