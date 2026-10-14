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
 * Session-expiry hook (PRD §5.1, D4): every 401 from a non-login endpoint
 * surfaces here — the app opens the INLINE re-login dialog over the intact
 * view. Never a silent re-login: no credential material exists in the browser
 * beyond the HttpOnly cookie, and no /api/login POST happens without the
 * user's dialog submit (VAL-AUTH-014). Non-blocking: the request parks (see
 * below) instead of rejecting, so callers simply wait out the dialog.
 */
let unauthorizedHandler: (() => void) | null = null

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler
}

/**
 * Relogin gate (web-session-expiry): a 401'd request parks on this promise
 * while the inline dialog is up; the dialog's successful login resolves it
 * and every parked request re-fires ONCE with the renewed session cookie
 * (VAL-AUTH-013 — same endpoint, same params, at most one re-issue). A
 * re-fired request that 401s again rejects instead of looping.
 */
let reloginGate: Promise<void> | null = null
let releaseRelogin: (() => void) | null = null

function awaitRelogin(): Promise<void> {
  if (reloginGate === null) {
    reloginGate = new Promise<void>((resolve) => {
      releaseRelogin = resolve
    })
  }
  return reloginGate
}

/** Aborting a parked caller releases it immediately without affecting peers. */
function waitForRelogin(signal?: AbortSignal | null): Promise<void> {
  const gate = awaitRelogin()
  if (!signal) return gate
  return new Promise((resolve, reject) => {
    const abort = () => {
      signal.removeEventListener('abort', abort)
      reject(new DOMException('The request was aborted', 'AbortError'))
    }
    if (signal.aborted) { abort(); return }
    signal.addEventListener('abort', abort, { once: true })
    void gate.then(() => {
      signal.removeEventListener('abort', abort)
      resolve()
    })
  })
}

/** Called by the re-login dialog after a successful login. */
export function notifyReloginSuccess(): void {
  invalidateCacheNamespace()
  const release = releaseRelogin
  reloginGate = null
  releaseRelogin = null
  release?.()
}

async function requestJson<T>(url: string, init?: RequestInit, reissued = false): Promise<T> {
  if (init?.signal?.aborted) throw new DOMException('The request was aborted', 'AbortError')
  let response: Response
  try {
    response = await fetch(url, { credentials: 'same-origin', ...init })
  } catch (err) {
    if (init?.signal?.aborted || (typeof err === 'object' && err !== null && 'name' in err && err.name === 'AbortError')) {
      throw new DOMException('The request was aborted', 'AbortError')
    }
    throw new ApiError(0, NETWORK_COPY)
  }
  if (init?.signal?.aborted) throw new DOMException('The request was aborted', 'AbortError')
  if (response.status === 204) return undefined as T

  let body: unknown = null
  try {
    body = await response.json()
  } catch (err) {
    if (init?.signal?.aborted || (typeof err === 'object' && err !== null && 'name' in err && err.name === 'AbortError')) {
      throw new DOMException('The request was aborted', 'AbortError')
    }
    body = null
  }
  if (init?.signal?.aborted) throw new DOMException('The request was aborted', 'AbortError')
  if (!response.ok) {
    // A 401 mid-session means the gateway session died. Login responses are
    // exempt: a login 401 (账号被停用) renders its copy on the login page and
    // must not trigger the re-login flow.
    if (response.status === 401 && !url.startsWith('/api/login')) {
      const handler = unauthorizedHandler
      handler?.()
      // Park until the inline dialog's successful login, then re-issue the
      // EXACT request once (PRD §5.1: 重登成功后重发失败的那个请求). Without a
      // registered handler there is no dialog to wait for — reject as before.
      if (handler !== null && !reissued) {
        await waitForRelogin(init?.signal)
        if (init?.signal?.aborted) {
          throw new DOMException('The request was aborted', 'AbortError')
        }
        return requestJson<T>(url, init, true)
      }
    }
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
  invalidateCacheNamespace()
}

export async function logout(): Promise<void> {
  try { await requestJson<void>('/api/logout', { method: 'POST' }) }
  finally { invalidateCacheNamespace() }
}

/**
 * Gateway health + config (decision D17): the login page shows `nasUrl` as
 * the non-editable NAS address (PRD §5.1 #1). No other runtime source exists
 * and no new /api route may be added (VAL-GW-001 exact surface).
 */
export function getHealth(): Promise<{ ok: boolean; nasUrl: string }> {
  return requestJson<{ ok: boolean; nasUrl: string }>('/health')
}

export function getFacets(space: Space, signal?: AbortSignal): Promise<Facets> {
  return requestJson<Facets>(`/api/facets?space=${encodeURIComponent(space)}`, { signal })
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

export function getCount(filter: Filter, signal?: AbortSignal): Promise<{ total: number }> {
  return requestJson<{ total: number }>('/api/count', {
    signal,
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify(filter),
  })
}

export function getFolders(space: Space, parent?: number, signal?: AbortSignal): Promise<FolderNode[]> {
  const params = new URLSearchParams({ space })
  if (parent !== undefined) params.set('parent', String(parent))
  return requestJson<FolderNode[]>(`/api/folders?${params.toString()}`, { signal })
}

export function getExif(id: number, space: Space = 'personal', signal?: AbortSignal): Promise<ExifMap> {
  return requestJson<ExifMap>(`/api/exif/${id}${spaceQuery(space)}`, { signal })
}

/**
 * The per-session cache namespace cookie the gateway sets at login (audit
 * issue 2). It is opaque and readable by design so the browser stamps it onto
 * thumbnail URLs: a shared browser then cannot reuse one account's cached
 * image after an account switch. Grants no access on its own.
 */
let cacheNamespace: string | null | undefined

export function invalidateCacheNamespace(): void {
  cacheNamespace = undefined
}

function readCacheNs(): string | null {
  if (cacheNamespace !== undefined) return cacheNamespace
  if (typeof document === 'undefined') return null
  const match = /(?:^|;\s*)spn_cns=([^;]*)/.exec(document.cookie)
  const value = match?.[1]
  try { cacheNamespace = value === undefined || value === '' ? null : decodeURIComponent(value) }
  catch { cacheNamespace = null }
  return cacheNamespace
}

/**
 * Space qualifier for media/EXIF URLs (audit issue 3): the gateway routes
 * shared reads to SYNO.FotoTeam.* and keys its side cache by space, so a
 * shared item id and a personal item id (different photos) never collide.
 * Personal is the contract default, so it is left implicit.
 */
function spaceQuery(space: Space): string {
  return space === 'shared' ? '?space=shared' : ''
}

/**
 * Immutable thumbnail URL (§6.4) — size ∈ {sm, m, xl}, never others (§6.6).
 * Carries the session cache namespace when present so private browser caches
 * stay per-account (audit issue 2), plus the space when not personal (issue 3);
 * before login the namespace is omitted.
 */
export function thumbUrl(
  id: number,
  cacheKey: string,
  size: 'sm' | 'm' | 'xl',
  space: Space = 'personal',
): string {
  // Invalidate images cached before the unit-ID addressing fix.
  const params = new URLSearchParams({ v: '2' })
  const ns = readCacheNs()
  if (ns !== null) params.set('ns', ns)
  if (space === 'shared') params.set('space', 'shared')
  const query = params.toString()
  const suffix = query === '' ? '' : `?${query}`
  return `/api/thumb/${id}/${encodeURIComponent(cacheKey)}/${size}${suffix}`
}

/** Original bytes — opens in a new tab (§7.6), never requested inline. */
export function originalUrl(id: number, space: Space = 'personal'): string {
  return `/api/original/${id}${spaceQuery(space)}`
}

/**
 * Gateway video stream (PRD §5.6, video-live): Streaming first with the
 * recorded Download fallback served server-side — one URL, one <video src>.
 * Only valid for `type: 'video' | 'live'` assets.
 */
export function videoUrl(id: number, space: Space = 'personal'): string {
  return `/api/video/${id}${spaceQuery(space)}`
}
