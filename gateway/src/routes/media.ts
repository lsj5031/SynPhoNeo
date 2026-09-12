import type { FastifyInstance, FastifyReply } from 'fastify'
import { assetSideKey } from '../assetSideCache.js'
import { GatewayError, SessionExpiredError } from '../errors.js'
import { API, apiFor, pathId, requireSession, spaceOf } from './shared.js'

/**
 * GET /api/thumb/:id/:cacheKey/:size · GET /api/original/:id · GET
 * /api/video/:id (PRD §8.3/§5.6 — video-live).
 *
 * All three routes resolve Asset.id → { space, unitId, cacheKey, thumb
 * readiness } from the page-DTO side cache BEFORE any NAS byte (D24: unit_id
 * is a DIFFERENT id space retained server-side from page responses; PRD §6.6:
 * readiness from the DTO, non-ready → 404 without touching the NAS). The
 * `?space=` query picks the NAS namespace (audit issue 3): the side cache is
 * keyed by it and every NAS call goes through apiFor(space), so a personal
 * and a shared item sharing a numeric id are never confused.
 * Stale-URL protection and the immutable header are gateway-side (D27: the
 * NAS validates neither). NAS binary answers are never trusted by status
 * alone (D20/D24): a JSON error envelope can ride on HTTP 200 — the body is
 * sniffed.
 */

/**
 * Thumb bytes are immutable for a given (session, item, cacheKey, size) but
 * belong to ONE account: `private` keeps shared/proxy caches from reusing
 * them, and the session-scoped `?ns=` token keeps a shared browser from
 * reusing a previous account's image (audit issue 2).
 */
const IMMUTABLE = 'private, max-age=31536000, immutable'
const THUMB_NOT_FOUND_COPY = '缩略图不存在或未就绪'
const ORIGINAL_NOT_FOUND_COPY = '原文件不存在'
const VIDEO_NOT_FOUND_COPY = '视频无法播放'

type ThumbSize = 'sm' | 'm' | 'xl'

function thumbSize(raw: string): ThumbSize {
  if (raw === 'sm' || raw === 'm' || raw === 'xl') return raw
  throw new GatewayError(400, 'size 必须是 sm、m 或 xl')
}

interface NasJsonEnvelope {
  success?: unknown
  error?: { code?: unknown }
}

/** True when the buffer looks like a NAS JSON envelope (D24 sniffing). */
function sniffEnvelope(body: Buffer): NasJsonEnvelope | null {
  if (!body.subarray(0, 1).toString('utf8').startsWith('{')) return null
  try {
    const parsed = JSON.parse(body.toString('utf8')) as unknown
    if (parsed === null || typeof parsed !== 'object') return null
    const env = parsed as NasJsonEnvelope
    return typeof env.success === 'boolean' || env.error !== undefined ? env : null
  } catch {
    return null
  }
}

/** Maps a sniffed failure envelope: 119 → 401 re-login; anything else → the route's 404. */
function throwForEnvelope(env: NasJsonEnvelope, notFoundCopy: string): never {
  if (env.error?.code === 119) throw new SessionExpiredError()
  throw new GatewayError(404, notFoundCopy)
}

export default async function mediaRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/thumb/:id/:cacheKey/:size', async (request, reply: FastifyReply) => {
    const session = requireSession(app, request)
    const space = spaceOf(request.query as Record<string, unknown>)
    const { id, cacheKey, size: rawSize } = request.params as {
      id: string
      cacheKey: string
      size: string
    }
    const itemId = pathId(id)
    const size = thumbSize(rawSize)
    if (cacheKey === '') throw new GatewayError(400, '无效的 cacheKey')
    // A URL stamped with another session's namespace is stale (e.g. after an
    // account switch): 404 instead of serving this session's bytes under it.
    const ns = (request.query as Record<string, unknown>).ns
    if (ns !== undefined && ns !== session.cacheNs) {
      throw new GatewayError(404, THUMB_NOT_FOUND_COPY)
    }

    // Validation order is the security/behavior contract: size + id shape
    // (400) → side-cache presence + cacheKey match + readiness (404, zero NAS
    // calls) → only then the NAS proxy (VAL-GW-019/020/029). The side cache is
    // session- AND space-scoped, so one account's page response never answers
    // another's and personal/shared ids never cross (audit issues 2/3).
    const side = app.recentAssets.lookup(assetSideKey(session.cacheNs, space, itemId))
    if (side === undefined || side.space !== space) {
      throw new GatewayError(404, THUMB_NOT_FOUND_COPY)
    }
    if (cacheKey !== side.cacheKey) {
      throw new GatewayError(404, '缩略图地址已过期，请刷新后重试')
    }
    if (side.thumb[size] !== true) throw new GatewayError(404, THUMB_NOT_FOUND_COPY)

    // D33: validated thumb bytes go through a byte-bounded LRU keyed
    // cacheNs:itemId:size:cacheKey — a hit makes ZERO NAS calls and holds no
    // semaphore (the cold-cache first-viewport floor, VAL-PERF-001/005/006);
    // the session namespace keeps two accounts' bytes apart (audit issue 2).
    // Only loader SUCCESS is cached: envelopes/404s throw and retry next call.
    const thumb = await app.thumbCache.getOrLoad(
      `${session.cacheNs}:${space}:${itemId}:${size}:${side.cacheKey}`,
      async () => {
        const bytes = await app.dsm.callBinary(
          apiFor(API.thumb, space),
          'get',
          { id: itemId, cache_key: side.cacheKey, type: 'unit', size },
          { sid: session.sid },
        )
        const env = sniffEnvelope(bytes.body)
        if (env !== null && env.success !== true) throwForEnvelope(env, THUMB_NOT_FOUND_COPY)
        if (bytes.statusCode !== 200 || !(bytes.contentType ?? '').startsWith('image/')) {
          // D20: NAS thumbnail failures are text/html — always the clean 404
          // (includes the sub-240px-original 404 even when the DTO said ready, D27).
          throw new GatewayError(404, THUMB_NOT_FOUND_COPY)
        }
        return { body: bytes.body, contentType: bytes.contentType ?? 'image/jpeg' }
      },
    )
    reply.type(thumb.contentType)
    reply.header('cache-control', IMMUTABLE)
    return reply.send(thumb.body)
  })

  app.get('/api/original/:id', async (request, reply: FastifyReply) => {
    const session = requireSession(app, request)
    const space = spaceOf(request.query as Record<string, unknown>)
    const { id } = request.params as { id: string }
    const itemId = pathId(id)

    const side = app.recentAssets.lookup(assetSideKey(session.cacheNs, space, itemId))
    if (side === undefined || side.space !== space) {
      throw new GatewayError(404, ORIGINAL_NOT_FOUND_COPY)
    }

    // D24: Download keys on unit_id (cache_key optional) — original bytes work
    // for photos AND videos regardless of thumbnail readiness.
    const bytes = await app.dsm.callBinary(
      apiFor(API.download, space),
      'download',
      { unit_id: [side.unitId] },
      { sid: session.sid },
    )
    const env = sniffEnvelope(bytes.body)
    if (env !== null && env.success !== true) throwForEnvelope(env, ORIGINAL_NOT_FOUND_COPY)
    if (bytes.statusCode !== 200 || (bytes.contentType ?? '').startsWith('text/')) {
      throw new GatewayError(404, ORIGINAL_NOT_FOUND_COPY)
    }
    if (bytes.contentType !== undefined) reply.type(bytes.contentType)
    if (bytes.contentDisposition !== undefined) {
      reply.header('content-disposition', bytes.contentDisposition)
    }
    return reply.send(bytes.body)
  })

  /** A Streaming/Download answer counts as media only when it is NOT a JSON
   *  error envelope and NOT a NAS text/html failure page. */
  function isMediaBytes(bytes: { statusCode: number; contentType?: string }): boolean {
    return bytes.statusCode === 200 && !(bytes.contentType ?? '').startsWith('text/')
  }

  app.get('/api/video/:id', async (request, reply: FastifyReply) => {
    const session = requireSession(app, request)
    const space = spaceOf(request.query as Record<string, unknown>)
    const { id } = request.params as { id: string }
    const itemId = pathId(id)

    const side = app.recentAssets.lookup(assetSideKey(session.cacheNs, space, itemId))
    if (side === undefined || side.space !== space) {
      throw new GatewayError(404, VIDEO_NOT_FOUND_COPY)
    }

    // PRD §5.6 fallback mechanic (API_MAP §4.5): Streaming FIRST — on this
    // DSM build every valid quality 404s for an untranscoded video (error 120
    // made `original` invalid) — then the original MP4 through Download
    // (D24: unit_id space, works regardless of thumbnail readiness). The
    // player mechanics are asserted behaviorally (VAL-LB-014), never by
    // internals.
    const streaming = await app.dsm.callBinary(
      apiFor(API.streaming, space),
      'streaming',
      { id: side.unitId, quality: 'original' },
      { sid: session.sid },
    )
    if (isMediaBytes(streaming) && sniffEnvelope(streaming.body) === null) {
      if (streaming.contentType !== undefined) reply.type(streaming.contentType)
      return reply.send(streaming.body)
    }

    const download = await app.dsm.callBinary(
      apiFor(API.download, space),
      'download',
      { unit_id: [side.unitId] },
      { sid: session.sid },
    )
    const env = sniffEnvelope(download.body)
    if (env !== null && env.success !== true) throwForEnvelope(env, VIDEO_NOT_FOUND_COPY)
    if (!isMediaBytes(download)) throw new GatewayError(404, VIDEO_NOT_FOUND_COPY)
    if (download.contentType !== undefined) reply.type(download.contentType)
    if (download.contentDisposition !== undefined) {
      reply.header('content-disposition', download.contentDisposition)
    }
    return reply.send(download.body)
  })
}
