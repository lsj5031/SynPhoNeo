import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import Fastify, { type FastifyError, type FastifyInstance, type FastifyServerOptions } from 'fastify'
import fastifyStatic from '@fastify/static'
import type { FastifyLoggerStreamDestination } from 'fastify/types/logger.js'
import { AssetSideCache } from './assetSideCache.js'
import { BucketCache, FacetCache, ThumbCache } from './caches.js'
import type { GatewayConfig } from './config.js'
import { DsmClient, type DsmTimeouts, type DsmTransport } from './dsm/client.js'
import {
  BODY_PARSE_COPY,
  BODY_TOO_LARGE_COPY,
  GatewayError,
  INTERNAL_COPY,
  NOT_FOUND_COPY,
} from './errors.js'
import { redactOptions, sanitizeMessage } from './log.js'
import authRoutes from './routes/auth.js'
import dataRoutes from './routes/data.js'
import exifRoutes from './routes/exif.js'
import facetRoutes from './routes/facets.js'
import folderRoutes from './routes/folders.js'
import mediaRoutes from './routes/media.js'
import { CNS_COOKIE, SESSION_COOKIE, SessionStore, parseCookies, serializeCookie } from './sessions.js'

/** pino destination for captured log lines (tests). */
export type LogStream = FastifyLoggerStreamDestination

/**
 * Fastify app factory (architecture.md §2) — never listens itself.
 * Tests drive the returned instance with fastify.inject; src/main.ts is the
 * listening entry.
 */

export interface BuildAppOptions {
  /** Injected DSM client (tests use a transport double — never a fake DSM). */
  dsm?: DsmClient
  /** Injected DSM transport only — the client then logs via the app logger. */
  dsmTransport?: DsmTransport
  /** DSM timeout override for slow real-NAS integration environments. */
  dsmTimeouts?: Partial<DsmTimeouts>
  /** Pino destination stream (tests capture log lines through it). */
  logStream?: LogStream
  /** Full Fastify logger options override (wins over logStream). */
  logger?: FastifyServerOptions['logger']
  /**
   * Web-dist root for production single-port serving (architecture §8:
   * `web/dist` via `@fastify/static`, one image one port). Explicit opt-in
   * only — defaults to `process.env.WEB_DIST_DIR`; when unset or missing
   * index.html the gateway serves API-only (dev/test behavior unchanged).
   */
  webDistDir?: string
}

declare module 'fastify' {
  interface FastifyRequest {
    workSignal: AbortSignal
  }
  interface FastifyInstance {
    sessions: SessionStore
    dsm: DsmClient
    /** Facet cache, TTL = FACET_TTL (PRD §6.4, default 600 s). */
    facets: FacetCache
    /** Bucket cache keyed by Filter + single-flight (VAL-GW-016/030); entries
     *  expire after BUCKET_TTL so the 60s re-pull sees library changes. */
    buckets: BucketCache
    /** D24: Asset.id → { unitId, cacheKey, thumb } side cache for the media proxy. */
    recentAssets: AssetSideCache
    /** D33: byte-bounded LRU of validated thumb bytes (hits make zero NAS calls). */
    thumbCache: ThumbCache
  }
}

export function buildApp(config: GatewayConfig, options: BuildAppOptions = {}): FastifyInstance {
  const logger: FastifyServerOptions['logger'] =
    options.logger ??
    ({
      level: config.logLevel,
      redact: redactOptions(),
      ...(options.logStream !== undefined ? { stream: options.logStream } : {}),
    } satisfies FastifyServerOptions['logger'])
  const app = Fastify({ logger })
  app.decorateRequest('workSignal')
  app.addHook('onRequest', async (request, reply) => {
    const controller = new AbortController()
    request.workSignal = controller.signal
    const abort = (): void => { controller.abort() }
    const close = (): void => {
      if (!reply.raw.writableFinished) abort()
      cleanup()
    }
    const cleanup = (): void => {
      request.raw.removeListener('aborted', abort)
      reply.raw.removeListener('close', close)
      reply.raw.removeListener('finish', cleanup)
    }
    request.raw.once('aborted', abort)
    reply.raw.once('close', close)
    reply.raw.once('finish', cleanup)
    if (request.raw.aborted || reply.raw.destroyed) abort()
  })

  if (config.sessionSecret === undefined) {
    app.log.warn(
      'session secret auto-generated for this process; set SESSION_SECRET for sessions that survive restarts (required in production)',
    )
  }
  const sessions = new SessionStore(config.sessionSecret ?? randomUUID(), {
    maxAgeMs: config.sessionTtl * 1000,
    maxSize: config.sessionMax,
    file: config.sessionFile,
  })
  app.addHook('onClose', async () => { sessions.flush() })
  const dsm =
    options.dsm ??
    new DsmClient({
      config,
      logger: app.log,
      ...(options.dsmTransport !== undefined ? { transport: options.dsmTransport } : {}),
      ...(options.dsmTimeouts !== undefined ? { timeouts: options.dsmTimeouts } : {}),
    })
  app.decorate('sessions', sessions)
  app.decorate('dsm', dsm)
  app.decorate('facets', new FacetCache(config.facetTtl * 1000, app.log))
  app.decorate('buckets', new BucketCache(50, config.bucketTtl * 1000, app.log))
  app.decorate('recentAssets', new AssetSideCache())
  app.decorate('thumbCache', new ThumbCache(config.thumbCacheMb * 1024 * 1024, app.log))

  // Production single-port serving (M4 docker-deploy, architecture §8):
  // explicit opt-in via options.webDistDir or WEB_DIST_DIR. Dev/test leave it
  // unset → API-only, existing 404 contracts unchanged.
  const candidate = options.webDistDir ?? process.env.WEB_DIST_DIR
  const resolved = candidate === undefined ? undefined : resolve(candidate)
  const webRoot =
    resolved !== undefined && existsSync(join(resolved, 'index.html')) ? resolved : undefined
  if (resolved !== undefined && webRoot === undefined) {
    app.log.warn({ event: 'web.static.missing', webDist: resolved },
      'WEB_DIST_DIR has no index.html; serving API only')
  }
  if (webRoot !== undefined) {
    void app.register(fastifyStatic, {
      root: webRoot,
      wildcard: false,
      preCompressed: true,
      cacheControl: false,
      setHeaders(response, path) {
        const hashed = /[/\\]assets[/\\].+-[A-Za-z0-9_-]{8,}\.[^/\\]+$/.test(path)
        response.setHeader('cache-control', hashed ? 'public, max-age=31536000, immutable' : 'no-cache')
      },
    })
  }

  // Renew persistent cookies on successful authenticated metadata requests.
  // This also upgrades existing browser-session cookies without another login.
  app.addHook('onSend', async (request, reply, payload) => {
    if (request.url.startsWith('/api/') &&
        !/^\/api\/(?:login|logout|thumb|original|video)(?:[/?]|$)/.test(request.url) &&
        reply.statusCode >= 200 && reply.statusCode < 300) {
      const cookie = parseCookies(request.headers.cookie)[SESSION_COOKIE]
      const session = sessions.resolveSession(cookie)
      if (session !== null && cookie !== undefined) {
        reply.header('set-cookie', [
          serializeCookie(SESSION_COOKIE, cookie, { maxAge: config.sessionTtl }),
          serializeCookie(CNS_COOKIE, session.cacheNs, { maxAge: config.sessionTtl, httpOnly: false }),
        ])
      }
    }
    return payload
  })

  // PRD §6.4: JSON endpoints are never cached (thumbnails opt out later —
  // their route serves `immutable` and must not be touched by this hook).
  app.addHook('onSend', async (request, reply, payload) => {
    if (request.url.startsWith('/api/') && !request.url.startsWith('/api/thumb/')) {
      reply.header('cache-control', 'no-store')
    }
    return payload
  })

  // Uniform error envelope: { code, message[, nasCode] } — no stack traces,
  // no raw NAS payloads, no 未知错误 (VAL-AUTH-019 / VAL-GW-023/024).
  app.setErrorHandler((error: FastifyError, request, reply) => {
    if (request.workSignal.aborted) {
      request.log.info({ event: 'gateway.cancelled' }, 'gateway.cancelled')
      return
    }
    if (error instanceof GatewayError) {
      const body: Record<string, unknown> = { code: error.status, message: error.message }
      if (error.nasCode !== undefined && error.nasCode !== error.status) body.nasCode = error.nasCode
      request.log.warn(
        { event: 'gateway.error', code: error.status, errName: error.name },
        'gateway.error',
      )
      void reply.status(error.status).send(body)
      return
    }
    // Fastify-level 4xx (body parser: invalid JSON, wrong content type, body
    // too large) — map to the status with PRD §5.1-appropriate copy instead
    // of the generic 500 (misc-gateway-nits #1). Any other unknown error stays
    // a 500 with the internal copy.
    const statusCode = 'statusCode' in error ? (error.statusCode as number | undefined) : undefined
    if (statusCode !== undefined && statusCode >= 400 && statusCode < 500) {
      const message = statusCode === 413 ? BODY_TOO_LARGE_COPY : BODY_PARSE_COPY
      request.log.warn(
        {
          event: 'gateway.error',
          code: statusCode,
          errName: error.name,
          errCode: 'code' in error ? String(error.code) : undefined,
        },
        'gateway.error',
      )
      void reply.status(statusCode).send({ code: statusCode, message })
      return
    }
    request.log.error(
      {
        event: 'gateway.error',
        errName: error.name,
        errCode: 'code' in error ? String(error.code) : undefined,
        msg: sanitizeMessage(error.message),
      },
      'gateway.error',
    )
    void reply.status(500).send({ code: 500, message: INTERNAL_COPY })
  })

  app.setNotFoundHandler((request, reply) => {
    // Production SPA fallback (M4 docker-deploy): when web/dist is served,
    // non-API GETs fall back to index.html so the SPA boots on any path.
    // /api/* + /health keep the JSON 404 contract (VAL-GW-001).
    if (
      webRoot !== undefined &&
      request.method === 'GET' &&
      !request.url.startsWith('/api') &&
      !request.url.startsWith('/health')
    ) {
      void reply.sendFile('index.html')
      return
    }
    void reply.status(404).send({ code: 404, message: NOT_FOUND_COPY })
  })

  // Health probe for services.yaml — no auth. nasUrl feeds the login page's
  // non-editable NAS address display (PRD §5.1 #1; decision D17: extending
  // this existing route instead of adding one beyond PRD §8.3, where every
  // other /api/* path must stay 404).
  app.get('/health', async () => ({ ok: true, nasUrl: config.nasUrl }))

  app.register(authRoutes)
  app.register(dataRoutes)
  app.register(facetRoutes)
  app.register(folderRoutes)
  app.register(exifRoutes)
  app.register(mediaRoutes)

  return app
}
