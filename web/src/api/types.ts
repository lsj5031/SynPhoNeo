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
  album: { id: number; name: string; coverId?: number; coverCacheKey?: string; count?: number }[]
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
 * Folder node (GET /api/folders → folder nodes, PRD §8.3). Shape provisional —
 * API_MAP marks folder/exif response shapes PENDING-INDEX; tighten when the
 * gateway mapper for folders lands.
 */
export interface FolderNode {
  id: number
  name: string
  parentId: number | null
}

/**
 * EXIF map (GET /api/exif/:id → "EXIF map", PRD §8.3). Display-string values;
 * provisional like FolderNode pending the populated-index probe.
 */
export type ExifMap = Record<string, string>
