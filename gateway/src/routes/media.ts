import { Readable } from 'node:stream'
import { finished } from 'node:stream/promises'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { SharedFlight } from '../sharedFlight.js'
import { mapAssetRow, type AssetSideEntry } from '../mapping/asset.js'
import type { ResolvedSession } from '../sessions.js'
import type { Space } from '../dto.js'
import { assetSideKey } from '../assetSideCache.js'
import type { DsmTransportResponse } from '../dsm/client.js'
import { GatewayError, SessionExpiredError } from '../errors.js'
import { API, PAGE_ADDITIONAL, apiFor, pathId, requireSession, spaceOf, withSharedGrace } from './shared.js'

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
const MAX_ENVELOPE_BYTES = 64 * 1024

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
  const text = body.toString('utf8').trimStart()
  if (!text.startsWith('{')) return null
  try {
    const parsed = JSON.parse(text) as unknown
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

interface InspectedBody {
  stream: Readable
  envelope: NasJsonEnvelope | null
  isJson: boolean
}

/** Read only enough to recognize small NAS error envelopes, then replay bytes. */
async function inspectBody(response: DsmTransportResponse): Promise<InspectedBody> {
  const source = response.bodyStream ?? Readable.from(response.body.length > 0 ? [response.body] : [])
  const iterator = source[Symbol.asyncIterator]()
  const chunks: Buffer[] = []
  const contentType = response.contentType?.toLowerCase() ?? ''
  const declaredJson = contentType.includes('/json') || contentType.includes('+json')
  let inspectJson = declaredJson
  let size = 0

  while (size < MAX_ENVELOPE_BYTES) {
    const next = await iterator.next()
    if (next.done) break
    const chunk = Buffer.isBuffer(next.value) ? next.value : Buffer.from(next.value)
    chunks.push(chunk)
    size += chunk.length
    if (!inspectJson) {
      const text = Buffer.concat(chunks).toString('utf8').trimStart()
      if (text.length > 0) {
        inspectJson = text.startsWith('{')
        if (!inspectJson) break
      }
    }
  }

  const prefix = Buffer.concat(chunks)
  const stream = Readable.from((async function* () {
    if (prefix.length > 0) yield prefix
    while (true) {
      const next = await iterator.next()
      if (next.done) return
      yield next.value
    }
  })())
  const envelope = inspectJson ? sniffEnvelope(prefix) : null
  // A byte range can begin anywhere in a binary file, including at a brace.
  // That prefix warrants inspection, but only a parsed DSM envelope or an
  // explicit JSON content type disqualifies the body as media.
  return { stream, envelope, isJson: declaredJson || envelope !== null }
}

async function drain(stream: Readable): Promise<void> {
  stream.resume()
  await finished(stream)
}

function isMediaResponse(response: DsmTransportResponse, isJson: boolean): boolean {
  return (
    (response.statusCode === 200 || response.statusCode === 206) &&
    !(response.contentType ?? '').toLowerCase().startsWith('text/') &&
    !isJson
  )
}

function copyMediaHeaders(reply: FastifyReply, response: DsmTransportResponse): void {
  if (response.contentType !== undefined) reply.type(response.contentType)
  if (response.contentDisposition !== undefined) reply.header('content-disposition', response.contentDisposition)
  if (response.contentLength !== undefined) reply.header('content-length', response.contentLength)
  if (response.contentRange !== undefined) reply.header('content-range', response.contentRange)
  if (response.acceptRanges !== undefined) reply.header('accept-ranges', response.acceptRanges)
  if (response.etag !== undefined) reply.header('etag', response.etag)
  if (response.lastModified !== undefined) reply.header('last-modified', response.lastModified)
}

async function sendMedia(
  reply: FastifyReply,
  response: DsmTransportResponse,
  stream: Readable,
): Promise<void> {
  copyMediaHeaders(reply, response)
  reply.code(response.statusCode).send(stream)
  await finished(reply.raw)
}

async function sendRangeNotSatisfiable(
  reply: FastifyReply,
  response: DsmTransportResponse,
  stream: Readable,
): Promise<void> {
  await drain(stream)
  if (response.contentRange !== undefined) reply.header('content-range', response.contentRange)
  if (response.acceptRanges !== undefined) reply.header('accept-ranges', response.acceptRanges)
  reply.code(416).send()
  await finished(reply.raw)
}

function rangeOptions(headers: Record<string, string | string[] | undefined>): {
  range?: string
  ifRange?: string
} {
  const range = headers.range
  if (
    typeof range !== 'string' ||
    range.length > 1024 ||
    !/^bytes=(?:\d+-\d*|-\d+)(?:,(?:\d+-\d*|-\d+))*$/i.test(range)
  ) {
    return {}
  }
  const ifRange = headers['if-range']
  return {
    range,
    ...(typeof ifRange === 'string' && ifRange.length <= 512 ? { ifRange } : {}),
  }
}

export default async function mediaRoutes(app: FastifyInstance): Promise<void> {
  const metadata = new SharedFlight<AssetSideEntry | undefined>()
  // Only a concrete missing rendition (HTTP 404) is remembered, briefly and
  // per authenticated session/space/unit/revision. Never cache auth failures.
  const missingRenditions = new Map<string, number>()
  async function resolveSide(session: ResolvedSession, space: Space, itemId: number, signal: AbortSignal) {
    const key = assetSideKey(session.cacheNs, space, itemId)
    const hit = app.recentAssets.lookup(key)
    app.log.info({ cache: 'asset-side', result: hit !== undefined ? 'hit' : metadata.has(key) ? 'shared' : 'miss' }, 'gateway.cache')
    if (hit !== undefined) return hit
    return metadata.run(key, async shared => {
      const data = await withSharedGrace(space, () => ({ list: [] }), () => app.dsm.call(
        apiFor(API.item, space), 'get', { id: [itemId], additional: PAGE_ADDITIONAL },
        { sid: session.sid, signal: shared },
      )) as { list?: unknown[] }
      const row = data?.list?.find(row => typeof row === 'object' && row !== null && (row as { id?: unknown }).id === itemId)
      if (row === undefined) return undefined
      const { side } = mapAssetRow(row, space)
      shared.throwIfAborted()
      if (side !== undefined) app.recentAssets.remember(key, side)
      return side
    }, signal)
  }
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

    // Validate namespace first, recover evicted metadata through Item.get,
    // then check cacheKey and readiness BEFORE fetching any media bytes.
    const side = await resolveSide(session, space, itemId, request.workSignal)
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
      async (signal) => {
        const bytes = await app.dsm.callBinary(
          apiFor(API.thumb, space),
          'get',
          { id: side.unitId, cache_key: side.cacheKey, type: 'unit', size },
          { sid: session.sid, signal },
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
      request.workSignal,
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

    const side = await resolveSide(session, space, itemId, request.workSignal)
    if (side === undefined || side.space !== space) {
      throw new GatewayError(404, ORIGINAL_NOT_FOUND_COPY)
    }

    // D24: Download keys on unit_id (cache_key optional) — original bytes work
    // for photos AND videos regardless of thumbnail readiness.
    const range = rangeOptions(request.headers)
    return await app.dsm.callBinaryStream(
      apiFor(API.download, space),
      'download',
      { unit_id: [side.unitId] },
      { sid: session.sid, signal: request.workSignal, ...range },
      async (response) => {
        const inspected = await inspectBody(response)
        if (response.statusCode === 416 && range.range !== undefined) {
          await sendRangeNotSatisfiable(reply, response, inspected.stream)
          return reply
        }
        if (inspected.envelope !== null && inspected.envelope.success !== true) {
          await drain(inspected.stream)
          throwForEnvelope(inspected.envelope, ORIGINAL_NOT_FOUND_COPY)
        }
        if (!isMediaResponse(response, inspected.isJson)) {
          await drain(inspected.stream)
          throw new GatewayError(404, ORIGINAL_NOT_FOUND_COPY)
        }
        await sendMedia(reply, response, inspected.stream)
        return reply
      },
    )
  })

  app.get('/api/video/:id', async (request, reply: FastifyReply) => {
    const session = requireSession(app, request)
    const space = spaceOf(request.query as Record<string, unknown>)
    const { id } = request.params as { id: string }
    const itemId = pathId(id)

    const side = await resolveSide(session, space, itemId, request.workSignal)
    if (side === undefined || side.space !== space) {
      throw new GatewayError(404, VIDEO_NOT_FOUND_COPY)
    }

    // PRD §5.6 fallback mechanic (API_MAP §4.5): Streaming FIRST — on this
    // DSM build every valid quality 404s for an untranscoded video (error 120
    // made `original` invalid) — then the original MP4 through Download
    // (D24: unit_id space, works regardless of thumbnail readiness). The
    // player mechanics are asserted behaviorally (VAL-LB-014), never by
    // internals.
    const range = rangeOptions(request.headers)
    const renditionKey = `${session.cacheNs}:${space}:${side.unitId}:${side.cacheKey}:high`
    const skipStreaming = (missingRenditions.get(renditionKey) ?? 0) > Date.now()
    if (!skipStreaming) missingRenditions.delete(renditionKey)
    app.log.info({ cache: 'streaming-fallback', result: skipStreaming ? 'hit' : 'miss' }, 'gateway.cache')
    const streamed = !skipStreaming && await app.dsm.callBinaryStream(
      apiFor(API.streaming, space),
      'streaming',
      { id: side.unitId, quality: 'high' },
      { sid: session.sid, signal: request.workSignal, ...range },
      async (response) => {
        const inspected = await inspectBody(response)
        if (response.statusCode === 416 && range.range !== undefined) {
          await sendRangeNotSatisfiable(reply, response, inspected.stream)
          return true
        }
        if (inspected.envelope !== null && inspected.envelope.success !== true) {
          await drain(inspected.stream)
          if (inspected.envelope.error?.code === 119) throwForEnvelope(inspected.envelope, VIDEO_NOT_FOUND_COPY)
          return false
        }
        if (!isMediaResponse(response, inspected.isJson)) {
          await drain(inspected.stream)
          if (response.statusCode === 404) {
            missingRenditions.set(renditionKey, Date.now() + 30_000)
            if (missingRenditions.size > 1000) {
              const oldest = missingRenditions.keys().next().value
              if (oldest !== undefined) missingRenditions.delete(oldest)
            }
          }
          return false
        }
        await sendMedia(reply, response, inspected.stream)
        return true
      },
    )
    if (streamed) return reply

    await app.dsm.callBinaryStream(
      apiFor(API.download, space),
      'download',
      { unit_id: [side.unitId] },
      { sid: session.sid, signal: request.workSignal, ...range },
      async (response) => {
        const inspected = await inspectBody(response)
        if (response.statusCode === 416 && range.range !== undefined) {
          await sendRangeNotSatisfiable(reply, response, inspected.stream)
          return
        }
        if (inspected.envelope !== null && inspected.envelope.success !== true) {
          await drain(inspected.stream)
          throwForEnvelope(inspected.envelope, VIDEO_NOT_FOUND_COPY)
        }
        if (!isMediaResponse(response, inspected.isJson)) {
          await drain(inspected.stream)
          throw new GatewayError(404, VIDEO_NOT_FOUND_COPY)
        }
        await sendMedia(reply, response, inspected.stream)
      },
    )
    return reply
  })
}
