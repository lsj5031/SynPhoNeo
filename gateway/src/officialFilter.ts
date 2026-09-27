import type { Filter, Space } from './dto.js'
import { GatewayError } from './errors.js'

/**
 * Filter DTO normalization + official-parameter encoding (API_MAP §5, §4.8).
 * Pure functions — unit-tested against the recorded-fixture conventions.
 *
 * Rules (all probe-determined, API_MAP):
 *  - arrays/objects ALWAYS JSON literals; scalars plain; never single-quote (§4.8, D22)
 *  - `to` end boundary is DAY-INCLUSIVE → send end-of-day 23:59:59 (D23)
 *  - folder_filter=[id] is RECURSIVE; the scalar folder_id spelling is IGNORED (§3 #8)
 *  - keyword mode (q non-empty) routes exclusively to Search.Search and drops
 *    every other condition (D3)
 *  - albumIds is REJECTED (400) — this DSM build silently ignores album_id on
 *    every with_filter API and exposes no album-items method (D31). Non-empty
 *    albumIds would otherwise return the UNFILTERED library: explicit 400,
 *    never silent wrong data.
 */

const DAY_SECONDS = 86_400

export function isSpace(value: unknown): value is Space {
  return value === 'personal' || value === 'shared'
}

function isInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value)
}

function isNonNegativeInt(value: unknown): value is number {
  return isInt(value) && value >= 0
}

function normalizeIds(value: unknown, field: string): number[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) throw new GatewayError(400, `筛选参数 ${field} 必须是数组`)
  return [...new Set(value.map((entry) => {
    if (!isNonNegativeInt(entry)) throw new GatewayError(400, `筛选参数 ${field} 含无效的 id`)
    return entry
  }))].sort((a, b) => a - b)
}

/** Last second of the UTC day containing `seconds` (official time is local-as-UTC, D12/D23). */
export function endOfDay(seconds: number): number {
  return Math.floor(seconds / DAY_SECONDS) * DAY_SECONDS + (DAY_SECONDS - 1)
}

/**
 * Validates + normalizes a raw Filter body. Absent arrays become [], absent
 * space defaults to personal (VAL-GW-027). Unknown fields are dropped — they
 * can never reach the NAS (VAL-GW-009). Malformed values → 400, no NAS call.
 */
export function normalizeFilter(input: unknown): Filter {
  // Non-object bodies (arrays, strings, numbers) are rejected — an ARRAY body
  // must never silently normalize to an empty Filter and hit the NAS
  // (misc-gateway-nits #3: reject with 400, zero NAS calls).
  if (input !== undefined && (typeof input !== 'object' || input === null || Array.isArray(input))) {
    throw new GatewayError(400, '筛选参数格式不正确')
  }
  // undefined (absent body) still defaults to a whole-library filter.
  const body = (input ?? {}) as Record<string, unknown>
  const space = body.space ?? 'personal'
  if (!isSpace(space)) throw new GatewayError(400, '筛选参数 space 必须是 personal 或 shared')

  for (const field of ['from', 'to'] as const) {
    const value = body[field]
    if (value !== undefined && !isNonNegativeInt(value)) {
      throw new GatewayError(400, `筛选参数 ${field} 必须是秒数`)
    }
  }
  if (body.folderId !== undefined && !isNonNegativeInt(body.folderId)) {
    throw new GatewayError(400, '筛选参数 folderId 无效')
  }
  if (body.includeSub !== undefined && typeof body.includeSub !== 'boolean') {
    throw new GatewayError(400, '筛选参数 includeSub 必须是布尔值')
  }
  if (body.itemType !== undefined && body.itemType !== 'photo' && body.itemType !== 'video') {
    throw new GatewayError(400, '筛选参数 itemType 必须是 photo 或 video')
  }
  if (body.q !== undefined && typeof body.q !== 'string') {
    throw new GatewayError(400, '筛选参数 q 必须是字符串')
  }
  // D31: album filtering is unsupported on this DSM build (album_id silently
  // ignored; no album-items API). Reject loudly instead of returning the
  // unfiltered library as if the album were applied.
  const albumIds = normalizeIds(body.albumIds, 'albumIds')
  if (albumIds.length > 0) {
    throw new GatewayError(
      400,
      '相册筛选暂不可用：本 DSM 的 with_filter 接口静默忽略 album_id 且无相册条目接口（PRD §13 D31）；请勿依赖相册条件',
    )
  }

  const q = typeof body.q === 'string' ? body.q.trim() : undefined
  return {
    space,
    ...(body.from !== undefined ? { from: body.from as number } : {}),
    ...(body.to !== undefined ? { to: body.to as number } : {}),
    ...(body.folderId !== undefined ? { folderId: body.folderId as number } : {}),
    ...(body.includeSub !== undefined ? { includeSub: body.includeSub as boolean } : {}),
    albumIds,
    personIds: normalizeIds(body.personIds, 'personIds'),
    cameraIds: normalizeIds(body.cameraIds, 'cameraIds'),
    lensIds: normalizeIds(body.lensIds, 'lensIds'),
    tagIds: normalizeIds(body.tagIds, 'tagIds'),
    ratings: normalizeIds(body.ratings, 'ratings'),
    ...(body.itemType !== undefined ? { itemType: body.itemType as 'photo' | 'video' } : {}),
    ...(q !== undefined && q !== '' ? { q } : {}),
  }
}

/** Non-keyword conditions that translate into official filter params. */
export function hasFilterConditions(filter: Filter): boolean {
  return (
    filter.from !== undefined ||
    filter.to !== undefined ||
    filter.folderId !== undefined ||
    filter.albumIds.length > 0 ||
    filter.personIds.length > 0 ||
    filter.cameraIds.length > 0 ||
    filter.lensIds.length > 0 ||
    filter.tagIds.length > 0 ||
    filter.ratings.length > 0 ||
    filter.itemType !== undefined
  )
}

/** True when the filter is in keyword mode (D3): q non-empty wins exclusively. */
export function isKeywordMode(filter: Filter): boolean {
  return filter.q !== undefined && filter.q.trim() !== ''
}

/**
 * Filter DTO → official `list_with_filter`/`count_with_filter`/`Timeline
 * get_with_filter` params (API_MAP §5). Keyword mode never calls this (D3).
 * Values stay plain JS — the DSM client JSON-encodes arrays/objects (§4.8).
 */
export function officialFilterParams(filter: Filter): Record<string, unknown> {
  const params: Record<string, unknown> = {}
  if (filter.from !== undefined || filter.to !== undefined) {
    params.time = [
      {
        ...(filter.from !== undefined ? { start_time: filter.from } : {}),
        // D23: the end boundary is DAY-INCLUSIVE — always the last second of
        // the wanted end day, so a month/day `to` never bleeds into the next.
        ...(filter.to !== undefined ? { end_time: endOfDay(filter.to) } : {}),
      },
    ]
  }
  // folder_filter is the recursive spelling; the scalar folder_id form is
  // IGNORED by count_with_filter (API_MAP §3 #8). includeSub has no distinct
  // official spelling on this build — folder_filter is always recursive.
  if (filter.folderId !== undefined) params.folder_filter = [filter.folderId]
  // album_id is deliberately never emitted (D31): non-empty albumIds already
  // 400'd in normalizeFilter, so no honest filter reaches this point with one.
  if (filter.personIds.length > 0) params.person = [...filter.personIds]
  if (filter.cameraIds.length > 0) params.camera = [...filter.cameraIds]
  if (filter.lensIds.length > 0) params.lens = [...filter.lensIds]
  if (filter.tagIds.length > 0) params.general_tag = [...filter.tagIds]
  if (filter.ratings.length > 0) params.rating = [...filter.ratings]
  if (filter.itemType !== undefined) params.item_type = [filter.itemType === 'photo' ? 0 : 1]
  return params
}

/** Search.Search params for keyword mode: ONLY the keyword (D3). */
export function keywordSearchParams(filter: Filter): Record<string, unknown> {
  return { keyword: (filter.q ?? '').trim() }
}

/** Shared pagination body validation for POST /api/items. */
export function normalizeItemsBody(input: unknown): { filter: Filter; offset: number; limit: number } {
  if (input !== undefined && (typeof input !== 'object' || input === null || Array.isArray(input))) {
    throw new GatewayError(400, '请求体格式不正确')
  }
  const body = (input ?? {}) as Record<string, unknown>
  if (body.offset !== undefined && !isNonNegativeInt(body.offset)) {
    throw new GatewayError(400, 'offset 必须是非负整数')
  }
  if (body.limit !== undefined && (!isInt(body.limit) || body.limit < 1 || body.limit > 500)) {
    throw new GatewayError(400, 'limit 必须是 1–500 的整数')
  }
  return {
    filter: normalizeFilter(input),
    offset: (body.offset as number | undefined) ?? 0,
    limit: (body.limit as number | undefined) ?? 200,
  }
}
