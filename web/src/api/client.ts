import type {
  Bucket,
  ExifMap,
  Facets,
  Filter,
  FolderNode,
  LoginBody,
  Page,
  Space,
} from './types'

/**
 * Typed client for the gateway HTTP surface (PRD §8.3). The frontend knows
 * ONLY these DTO shapes (architecture invariant 2) and the gateway error
 * envelope `{ code, message, nasCode? }` (VAL-AUTH-019).
 */

/** Network-level failure (gateway unreachable) — no server copy exists. */
const NETWORK_COPY = '网络连接失败，请检查网络'
/** Defensive fallback for non-envelope error bodies; never 未知错误 (§7.9). */
const REQUEST_FAILED_COPY = '请求失败，请稍后重试'

export class ApiError extends Error {
  readonly status: number
  readonly nasCode?: number

  constructor(status: number, message: string, nasCode?: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.nasCode = nasCode
  }
}

const JSON_HEADERS = { 'content-type': 'application/json' }

/**
 * Placeholder hook for session expiry (PRD §5.1; the inline re-login dialog is
 * the later web-session-expiry feature): every 401 from a non-login endpoint
 * surfaces here. The app registers a handler that tears the session down and
 * returns to the login page — never a silent re-login (D4). Non-blocking: the
 * request still rejects with ApiError, so callers fail gracefully.
 */
let unauthorizedHandler: (() => void) | null = null

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(url, { credentials: 'same-origin', ...init })
  } catch {
    throw new ApiError(0, NETWORK_COPY)
  }
  if (response.status === 204) return undefined as T

  let body: unknown = null
  try {
    body = await response.json()
  } catch {
    body = null
  }
  if (!response.ok) {
    // A 401 mid-session means the gateway session died. Login responses are
    // exempt: a login 401 (账号被停用) renders its copy on the login page and
    // must not trigger session teardown.
    if (response.status === 401 && !url.startsWith('/api/login')) unauthorizedHandler?.()
    const envelope = body as { message?: string; nasCode?: number } | null
    throw new ApiError(
      response.status,
      envelope?.message || REQUEST_FAILED_COPY,
      envelope?.nasCode,
    )
  }
  return body as T
}

export async function login(body: LoginBody): Promise<void> {
  await requestJson<void>('/api/login', {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify(body),
  })
}

export async function logout(): Promise<void> {
  await requestJson<void>('/api/logout', { method: 'POST' })
}

/**
 * Gateway health + config (decision D17): the login page shows `nasUrl` as
 * the non-editable NAS address (PRD §5.1 #1). No other runtime source exists
 * and no new /api route may be added (VAL-GW-001 exact surface).
 */
export function getHealth(): Promise<{ ok: boolean; nasUrl: string }> {
  return requestJson<{ ok: boolean; nasUrl: string }>('/health')
}

export function getFacets(space: Space): Promise<Facets> {
  return requestJson<Facets>(`/api/facets?space=${encodeURIComponent(space)}`)
}

/**
 * Optional AbortSignal params (PRD §6.3 切筛选 abort): the sparse engine
 * aborts in-flight bucket/page pulls on filter changes and unmount.
 */
export function getBuckets(filter: Filter, signal?: AbortSignal): Promise<Bucket[]> {
  return requestJson<Bucket[]>('/api/buckets', {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify(filter),
    signal,
  })
}

export function getItems(filter: Filter, offset: number, limit: number, signal?: AbortSignal): Promise<Page> {
  return requestJson<Page>('/api/items', {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ ...filter, offset, limit }),
    signal,
  })
}

export function getCount(filter: Filter): Promise<{ total: number }> {
  return requestJson<{ total: number }>('/api/count', {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify(filter),
  })
}

export function getFolders(space: Space, parent?: number): Promise<FolderNode[]> {
  const params = new URLSearchParams({ space })
  if (parent !== undefined) params.set('parent', String(parent))
  return requestJson<FolderNode[]>(`/api/folders?${params.toString()}`)
}

export function getExif(id: number): Promise<ExifMap> {
  return requestJson<ExifMap>(`/api/exif/${id}`)
}

/** Immutable thumbnail URL (§6.4) — size ∈ {sm, m, xl}, never others (§6.6). */
export function thumbUrl(id: number, cacheKey: string, size: 'sm' | 'm' | 'xl'): string {
  return `/api/thumb/${id}/${encodeURIComponent(cacheKey)}/${size}`
}

/** Original bytes — opens in a new tab (§7.6), never requested inline. */
export function originalUrl(id: number): string {
  return `/api/original/${id}`
}
