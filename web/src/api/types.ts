/**
 * DTO types — the ONLY data shapes the frontend knows (PRD §8.3).
 *
 * The gateway maps official NAS responses to these shapes; the frontend never
 * sees official API shapes (architecture.md §9, invariant 2).
 */

export type Space = 'personal' | 'shared'

export type AssetType = 'photo' | 'video' | 'live'

export interface Asset {
  id: number
  /** D30: display filename — PRD §7.8 `<img alt>` uses it verbatim. */
  filename: string
  type: AssetType
  /** Seconds. Local-time-encoded-as-UTC — display via UTC methods only (PRD §8.4, D12). */
  takenAt: number
  folderId: number
  cacheKey: string
  /** Thumbnail readiness per size; not-ready sizes must not be requested (PRD §6.6). */
  thumb: { sm: boolean; m: boolean; xl: boolean }
  width?: number
  height?: number
  orientation?: number
  /** D25: never populated by the gateway (rows carry no rating) — filter/count-only, P0 shows no stars. */
  rating?: number
  /** Videos only (P1). */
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
  // D31: the gateway omits `album` — the album dimension is hidden (this DSM
  // build silently ignores album_id on every with_filter API). The popover
  // code for it stays (re-enable per PRD §13 D31) but is unreachable while
  // the key is absent (VAL-FLT-002: missing facet key → button not rendered).
  album?: { id: number; name: string; coverId?: number; coverCacheKey?: string; count?: number }[]
  /** Folder dimension (VAL-FLT-016): root year folders, single-select. */
  folder?: { id: number; name: string }[]
  hasRating: boolean
}

export interface Filter {
  space: Space
  /** Seconds (UTC-encoded, §8.4). */
  from?: number
  to?: number
  folderId?: number
  includeSub?: boolean
  albumIds: number[]
  personIds: number[]
  cameraIds: number[]
  lensIds: number[]
  tagIds: number[]
  /** 1..5 */
  ratings: number[]
  itemType?: 'photo' | 'video'
  /** Non-empty keyword mode: other conditions are ignored (PRD §8.3 D3, P0). */
  q?: string
}

export interface Page {
  offset: number
  items: Asset[]
}

/** POST /api/login body (PRD §8.3 HTTP surface). */
export interface LoginBody {
  account: string
  password: string
  otp?: string
  remember?: boolean
}

/**
 * Folder node (GET /api/folders → folder nodes, PRD §8.3). Final shape per the
 * gateway mapper (API_MAP §4.6): official Folder rows carry the full path as
 * name ("/2017") — the gateway derives the leaf display segment; `parentId`
 * is null for the virtual root listing and the requested parent id otherwise.
 */
export interface FolderNode {
  id: number
  name: string
  parentId: number | null
}

/**
 * EXIF map (GET /api/exif/:id → "EXIF map", PRD §8.3). Final shape per the
 * gateway mapper (API_MAP §4.1): raw EXIF tag names → display strings
 * (e.g. "Model" → "ILCE-7M4", "Date and Time (original)" → "2026:08:28
 * 23:37:34"); absent fields are simply missing keys (the lightbox line
 * skips them, §5.2). 404 envelope = 照片不存在或没有 EXIF.
 */
export type ExifMap = Record<string, string>
