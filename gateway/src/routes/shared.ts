import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Space } from '../dto.js'
import { GatewayError, NasApiError } from '../errors.js'
import { SESSION_COOKIE, parseCookies, type ResolvedSession } from '../sessions.js'

/**
 * Shared helpers for the data endpoints: the session guard, the space→API
 * prefix switch, and the shared-space grace mapping (API_MAP §4.10: FotoTeam
 * answers 801 for the isolated account → HTTP 200 with well-formed EMPTY
 * DTOs — never 500, never a raw passthrough; VAL-GW-011/028).
 */

/** Resolves the gateway session or throws the 401 envelope (no NAS call). */
export function requireSession(app: FastifyInstance, request: FastifyRequest): ResolvedSession {
  const cookies = parseCookies(request.headers.cookie)
  const session = app.sessions.resolveSession(cookies[SESSION_COOKIE])
  if (session === null) throw new GatewayError(401, '登录已过期，请重新登录')
  return session
}

/** space=shared routes EVERY call to the SYNO.FotoTeam.* mirror (D13-style). */
export function apiFor(baseApi: string, space: Space): string {
  return space === 'shared' ? `SYNO.FotoTeam.${baseApi.slice('SYNO.Foto.'.length)}` : baseApi
}

export const API = {
  item: 'SYNO.Foto.Browse.Item',
  timeline: 'SYNO.Foto.Browse.Timeline',
  folder: 'SYNO.Foto.Browse.Folder',
  album: 'SYNO.Foto.Browse.Album',
  filter: 'SYNO.Foto.Search.Filter',
  search: 'SYNO.Foto.Search.Search',
  thumb: 'SYNO.Foto.Thumbnail',
  download: 'SYNO.Foto.Download',
  streaming: 'SYNO.Foto.Streaming',
} as const

/** Page `additional` set: thumbnails + display metadata + video duration (API_MAP §5). */
export const PAGE_ADDITIONAL = ['thumbnail', 'resolution', 'orientation', 'video_meta']

/**
 * Runs `call` and maps the shared-space permission error 801 to `empty` —
 * the isolated account sees graceful empty states, never an error. Any other
 * NAS failure propagates (mapped envelope, honest error).
 */
export async function withSharedGrace<T>(space: Space, empty: () => T, call: () => Promise<T>): Promise<T> {
  try {
    return await call()
  } catch (err) {
    if (space === 'shared' && err instanceof NasApiError && err.dsmCode === 801) return empty()
    throw err
  }
}

/** Parses the `space` query param; absent → personal (VAL-GW-027). */
export function spaceOf(query: Record<string, unknown>): Space {
  const space = query.space ?? 'personal'
  if (space !== 'personal' && space !== 'shared') {
    throw new GatewayError(400, 'space 必须是 personal 或 shared')
  }
  return space
}

/** Parses a non-negative-integer query param (folders `parent`). */
export function intQuery(query: Record<string, unknown>, name: string): number | undefined {
  const raw = query[name]
  if (raw === undefined) return undefined
  const value = Number(raw)
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new GatewayError(400, `${name} 必须是非负整数`)
  }
  return value
}

/** Parses a numeric path id; malformed → 400 WITHOUT any NAS call (VAL-GW-029). */
export function pathId(raw: string | undefined): number {
  if (raw === undefined || !/^\d+$/.test(raw)) throw new GatewayError(400, '无效的 id')
  const id = Number(raw)
  if (!Number.isSafeInteger(id)) throw new GatewayError(400, '无效的 id')
  return id
}
