import { readFileSync } from 'node:fs'
import { performance } from 'node:perf_hooks'
import type { Readable } from 'node:stream'
import { Pool } from 'undici'
import type { GatewayConfig } from '../config.js'
import type { LoggerLike } from '../log.js'
import { GatewayError, NasBadResponseError, NasUnreachableError, QueueOverflowError, SessionExpiredError, WhitelistError } from '../errors.js'
import { Semaphore, SemaphorePool } from '../semaphores.js'
import { classifyTransportError, errorForNasCode, isConnectError } from './errors.js'
import { assertReadMethod, canonicalApi } from './whitelist.js'

/**
 * DSM client — the single NAS transport boundary (undici pool with
 * keep-alive). Responsibilities:
 *  - read-only whitelist check BEFORE any transport byte (VAL-GW-007)
 *  - DSM parameter encoding (arrays/objects as JSON literals, scalars plain —
 *    API_MAP §4.8; never single-quoted)
 *  - semaphores (list 2 / thumb 8) with queue > 200 → 503 (PRD §6.6)
 *  - timeouts (list 10s / thumb 15s) mapped to clean errors (VAL-GW-014)
 *  - envelope parsing + error mapping (119 → 401, Auth 4xx → PRD §5.1 copy)
 *  - per-call structured logging: api/method/class/duration/result +
 *    in-flight counters — NEVER params, sid, credentials, or URLs (PRD §6.6)
 */

export type DsmCallClass = 'list' | 'thumb' | 'unmetered'

export interface DsmTransportRequest {
  path: string
  body: string
  signal: AbortSignal
  /** JSON calls POST form-encoded; binary endpoints GET with params in the URL (API_MAP §4.5 kit-verified pattern). */
  method?: 'POST' | 'GET'
  /** Stream the upstream response instead of buffering it. */
  streamResponse?: boolean
  /** Browser media range headers, forwarded individually (never arbitrary headers). */
  range?: string
  ifRange?: string
}

export interface DsmTransportResponse {
  statusCode: number
  /** Raw response bytes — JSON envelopes are the UTF-8 text of this buffer. */
  body: Buffer
  /** Present for streamed binary responses; `body` is then empty. */
  bodyStream?: Readable
  contentType?: string
  contentDisposition?: string
  contentLength?: string
  contentRange?: string
  acceptRanges?: string
  etag?: string
  lastModified?: string
}

export type DsmTransport = (request: DsmTransportRequest) => Promise<DsmTransportResponse>

/** PRD §6.6 timeout budgets. Tests may shrink them; production never does. */
export const DEFAULT_TIMEOUTS: DsmTimeouts = { list: 10_000, thumb: 15_000, auth: 20_000 }

export interface DsmTimeouts {
  list: number
  thumb: number
  auth: number
}

export interface DsmClientOptions {
  config: GatewayConfig
  logger: LoggerLike
  /** Test seam: replaces the undici pool transport (transport double). */
  transport?: DsmTransport
  semaphores?: SemaphorePool
  timeouts?: Partial<DsmTimeouts>
}

export interface CallOptions {
  signal?: AbortSignal
  klass?: DsmCallClass
  timeoutMs?: number
  /** NAS sid — rides in the query string (proven pattern), never the body. */
  sid?: string
  version?: number
}

export interface BinaryStreamOptions extends CallOptions {
  signal?: AbortSignal
  range?: string
  ifRange?: string
}

interface NasEnvelope {
  success?: boolean
  data?: unknown
  error?: { code?: number }
}

const DEVICE_NAME = 'SynPhoNeo'
const AUTH_API = 'SYNO.API.Auth'
/** Recipe-verified login/logout version (architecture §4) — NOT Info's max. */
const AUTH_VERSION = 6

/** API_MAP §1 fallback versions until API.Info answers at startup. */
const DEFAULT_VERSIONS: Readonly<Record<string, number>> = {
  'SYNO.API.Info': 1,
  'SYNO.API.Auth': 6,
  'SYNO.Foto.Browse.Item': 7,
  'SYNO.Foto.Browse.Timeline': 6,
  'SYNO.Foto.Browse.Folder': 2,
  'SYNO.Foto.Browse.Album': 5,
  'SYNO.Foto.Browse.Person': 3,
  'SYNO.Foto.Search.Filter': 4,
  'SYNO.Foto.Search.Search': 7,
  'SYNO.Foto.Thumbnail': 2,
  'SYNO.Foto.Download': 2,
  'SYNO.Foto.Streaming': 2,
  'SYNO.Foto.Browse.Diff': 7,
}

/** DSM param encoding (API_MAP §4.8): arrays/objects as JSON literals. */
export function encodeParamValue(value: unknown): string {
  if (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    value === null
  ) {
    return String(value)
  }
  return JSON.stringify(value)
}

function timeoutClassFor(klass: DsmCallClass): keyof DsmTimeouts {
  if (klass === 'thumb') return 'thumb'
  if (klass === 'unmetered') return 'auth'
  return 'list'
}

function resultFor(err: unknown): string | number {
  if (err instanceof Error && err.name === 'AbortError') return 'cancelled'
  if (err instanceof WhitelistError) return 'whitelist'
  if (err instanceof QueueOverflowError) return 'queue_overflow'
  if (err instanceof SessionExpiredError) return 119
  if (err instanceof GatewayError) return err.nasCode ?? err.status
  return 'unknown'
}

export class DsmClient {
  readonly semaphores: SemaphorePool
  private readonly config: GatewayConfig
  private readonly logger: LoggerLike
  private readonly transport: DsmTransport
  private readonly timeouts: DsmTimeouts
  private readonly versions = new Map<string, number>()
  private readonly pool: Pool | null = null

  constructor(options: DsmClientOptions) {
    this.config = options.config
    this.logger = options.logger
    this.timeouts = { ...DEFAULT_TIMEOUTS, ...options.timeouts }
    this.semaphores =
      options.semaphores ??
      new SemaphorePool(options.config.listConcurrency, options.config.thumbConcurrency)
    if (options.transport !== undefined) {
      this.transport = options.transport
    } else {
      this.pool = makePool(options.config)
      this.transport = makePoolTransport(this.pool)
    }
  }

  /** Fetches + caches SYNO.API.Info once at startup and logs the map. */
  async initApiInfo(): Promise<void> {
    try {
      const data = (await this.call('SYNO.API.Info', 'query', {
        query: 'SYNO.Foto.,SYNO.FotoTeam.,SYNO.API.Auth',
      }, { klass: 'unmetered', version: 1 })) as Record<string, { maxVersion?: number }> | null
      if (data === null || typeof data !== 'object') return
      for (const [name, entry] of Object.entries(data)) {
        if (entry !== null && typeof entry === 'object' && typeof entry.maxVersion === 'number') {
          this.versions.set(name, entry.maxVersion)
          this.versions.set(canonicalApi(name), entry.maxVersion)
        }
      }
      this.logger.info({ count: Object.keys(data).length }, 'api.info.cached')
    } catch (err) {
      // Startup stays resilient: built-in API_MAP versions apply until the
      // NAS answers. Never crash the gateway over the version probe.
      this.logger.warn(
        { errName: err instanceof Error ? err.name : 'unknown', result: 'unreachable' },
        'api.info.startup-failed',
      )
    }
  }

  versionFor(api: string): number {
    const canonical = canonicalApi(api)
    const cached = this.versions.get(canonical) ?? this.versions.get(api)
    if (cached !== undefined) return cached
    return DEFAULT_VERSIONS[canonical] ?? DEFAULT_VERSIONS[api] ?? 1
  }

  async call(
    api: string,
    method: string,
    params: Record<string, unknown> = {},
    options: CallOptions = {},
  ): Promise<unknown> {
    options = { ...options }
    const klass = options.klass ?? 'list'
    return this.execute(api, method, params, options, klass, () =>
      this.send(api, method, params, options, klass),
    )
  }

  /**
   * Binary endpoint call (Thumbnail get / Download download): returns the RAW
   * transport response — NO envelope parsing, NO status-based guessing.
   * NAS binary endpoints answer failures as text/html 404 (Thumbnail) or as a
   * JSON error envelope riding on HTTP 200 (Download, D24) — the route sniffs
   * the body and maps it (D20/D24). Media bytes ride the thumb semaphore
   * (≤8; the list class stays free for metadata calls) with the thumb timeout.
   */
  async callBinary(
    api: string,
    method: string,
    params: Record<string, unknown> = {},
    options: CallOptions = {},
  ): Promise<DsmTransportResponse> {
    options = { ...options }
    const klass = options.klass ?? 'thumb'
    return this.execute(api, method, params, options, klass, () =>
      this.sendBinary(api, method, params, options, klass, false),
    )
  }

  /**
   * Streams a binary response while retaining its semaphore until `consume`
   * finishes. The upstream timeout covers response headers only; the caller's
   * signal can still cancel the body stream if the downstream client leaves.
   */
  async callBinaryStream<T>(
    api: string,
    method: string,
    params: Record<string, unknown> = {},
    options: BinaryStreamOptions = {},
    consume: (response: DsmTransportResponse) => Promise<T>,
  ): Promise<T> {
    options = { ...options }
    const klass = options.klass ?? 'thumb'
    return this.execute(api, method, params, options, klass, async () => {
      const response = await this.sendBinary(api, method, params, options, klass, true)
      try {
        return await consume(response)
      } finally {
        response.bodyStream?.destroy()
      }
    }, true)
  }

  /** Shared call boundary: whitelist → semaphore → send → structured log (PRD §6.6). */
  private async execute<T>(
    api: string,
    method: string,
    params: Record<string, unknown>,
    options: CallOptions,
    klass: DsmCallClass,
    run: () => Promise<T>,
    stream = false,
  ): Promise<T> {
    const started = performance.now()
    let semaphore: Semaphore | null = null
    let result: string | number = 'ok'
    let admitted: number | undefined
    let streamHeld = false
    const budget = options.timeoutMs ?? this.timeouts[timeoutClassFor(klass)]
    const queueController = new AbortController()
    const queueDeadline = queueController.signal
    const queueTimer = setTimeout(() => queueController.abort(new DOMException('queue deadline exceeded', 'TimeoutError')), budget)
    const admission = options.signal === undefined ? queueDeadline : AbortSignal.any([options.signal, queueDeadline])
    try {
      // Security boundary: reject before any transport activity (VAL-GW-007).
      // Rejections are logged too — the whitelist is security-relevant.
      assertReadMethod(api, method)

      semaphore =
        klass === 'list' ? this.semaphores.list : klass === 'thumb' ? this.semaphores.thumb : null
      if (stream && klass === 'thumb') {
        await this.semaphores.stream.acquire(admission)
        streamHeld = true
      }
      if (semaphore !== null) await semaphore.acquire(admission)
      admitted = performance.now()
      clearTimeout(queueTimer)
      options.timeoutMs = Math.max(1, budget - (admitted - started))
      const held = semaphore
      try {
        return await run()
      } finally {
        held?.release()
      }
    } catch (err) {
      const failure = options.signal?.aborted ? options.signal.reason
        : queueDeadline.aborted && admitted === undefined ? classifyTransportError(err, this.config.nasUrl) : err
      result = options.signal?.aborted ? 'cancelled' : resultFor(failure)
      throw failure
    } finally {
      clearTimeout(queueTimer)
      if (streamHeld) this.semaphores.stream.release()
      const ended = performance.now()
      this.logger.info(
        {
          api,
          method,
          klass,
          durationMs: Math.round(ended - started),
          queueMs: Math.round((admitted ?? ended) - started),
          upstreamMs: admitted === undefined ? 0 : Math.round(ended - admitted),
          result,
          inFlight: semaphore?.inFlight ?? 0,
          queued: semaphore?.queued ?? 0,
          // VAL-FLT-026 evidence: param NAMES only (never values) — and never
          // for Auth calls, whose param names are credential-shaped (§6.6).
          ...(canonicalApi(api) === AUTH_API ? {} : { paramKeys: Object.keys(params) }),
        },
        'dsm.call',
      )
    }
  }

  /**
   * Login per the VERIFIED recipe (architecture §4): version 6, format=sid,
   * NO `session` parameter, enable_device_token=yes + device_name=SynPhoNeo.
   * With a remembered device id: device_id + device_name, no otp_code.
   * A rejected device token that still demands OTP (403) is retried exactly
   * once with the user-submitted OTP — never brute-forced.
   */
  async login(args: {
    account: string
    password: string
    otp?: string
    deviceId?: string
    signal?: AbortSignal
  }): Promise<{ sid: string; did?: string }> {
    if (args.deviceId !== undefined) {
      try {
        return await this.authLogin(args.account, args.password, {
          device_id: args.deviceId,
          device_name: DEVICE_NAME,
        }, args.signal)
      } catch (err) {
        if (
          args.otp !== undefined &&
          err instanceof GatewayError &&
          err.nasCode === 403
        ) {
          return await this.authLogin(args.account, args.password, {
            enable_device_token: 'yes',
            device_name: DEVICE_NAME,
            otp_code: args.otp,
          }, args.signal)
        }
        throw err
      }
    }
    const data = await this.authLogin(args.account, args.password, {
      enable_device_token: 'yes',
      device_name: DEVICE_NAME,
      ...(args.otp !== undefined ? { otp_code: args.otp } : {}),
    }, args.signal)
    return data
  }

  async logout(sid: string, signal?: AbortSignal): Promise<void> {
    await this.call(AUTH_API, 'logout', {}, {
      klass: 'unmetered',
      timeoutMs: this.timeouts.auth,
      version: AUTH_VERSION,
      sid,
      signal,
    })
  }

  /** Destroys the connection pool (integration-test teardown). */
  async close(): Promise<void> {
    if (this.pool !== null) await this.pool.destroy()
  }

  private async authLogin(
    account: string,
    password: string,
    extra: Record<string, string>,
    signal?: AbortSignal,
  ): Promise<{ sid: string; did?: string }> {
    const data = (await this.call(AUTH_API, 'login', {
      account,
      passwd: password,
      format: 'sid',
      ...extra,
    }, { klass: 'unmetered', timeoutMs: this.timeouts.auth, version: AUTH_VERSION, signal })) as {
      sid?: string
      did?: string
    } | null
    if (data === null || typeof data !== 'object' || typeof data.sid !== 'string' || data.sid === '') {
      throw new NasBadResponseError()
    }
    return { sid: data.sid, did: typeof data.did === 'string' ? data.did : undefined }
  }

  private async send(
    api: string,
    method: string,
    params: Record<string, unknown>,
    options: CallOptions,
    klass: DsmCallClass,
  ): Promise<unknown> {
    const version = options.version ?? this.versionFor(api)
    const body = new URLSearchParams({ api, version: String(version), method })
    for (const [key, value] of Object.entries(params)) {
      if (value === undefined) continue
      body.set(key, encodeParamValue(value))
    }
    const sid = options.sid
    const path = `/webapi/entry.cgi${sid !== undefined ? `?_sid=${encodeURIComponent(sid)}` : ''}`
    const timeoutMs = options.timeoutMs ?? this.timeouts[timeoutClassFor(klass)]
    const response = await this.transportCall(
      { path, body: body.toString(), signal: options.signal ?? new AbortController().signal, method: 'POST' },
      timeoutMs,
    )

    let parsed: unknown
    try {
      parsed = JSON.parse(response.body.toString('utf8')) as unknown
    } catch (err) {
      // NAS binary/error endpoints answer text/html on failure (API_MAP §4.5).
      throw new NasBadResponseError(err)
    }
    const envelope = parsed as NasEnvelope
    if (envelope.success !== true) {
      throw errorForNasCode(api, method, envelope.error?.code ?? -1)
    }
    return envelope.data
  }

  /** Binary endpoints: GET entry.cgi with ALL params (incl. _sid) in the URL — the kit-verified pattern (API_MAP §4.5). */
  private async sendBinary(
    api: string,
    method: string,
    params: Record<string, unknown>,
    options: BinaryStreamOptions,
    klass: DsmCallClass,
    streamResponse: boolean,
  ): Promise<DsmTransportResponse> {
    const version = options.version ?? this.versionFor(api)
    const search = new URLSearchParams({ api, version: String(version), method })
    for (const [key, value] of Object.entries(params)) {
      if (value === undefined) continue
      search.set(key, encodeParamValue(value))
    }
    const sid = options.sid
    if (sid !== undefined) search.set('_sid', sid)
    const timeoutMs = options.timeoutMs ?? this.timeouts[timeoutClassFor(klass)]
    return this.transportCall(
      {
        path: `/webapi/entry.cgi?${search.toString()}`,
        body: '',
        signal: options.signal ?? new AbortController().signal,
        method: 'GET',
        streamResponse,
        ...(options.range !== undefined ? { range: options.range } : {}),
        ...(options.ifRange !== undefined ? { ifRange: options.ifRange } : {}),
      },
      timeoutMs,
      streamResponse,
    )
  }

  /** Client-side deadline race on top of the abort signal + transport-error mapping. */
  private async transportCall(
    request: DsmTransportRequest,
    timeoutMs: number,
    headersOnly = false,
  ): Promise<DsmTransportResponse> {
    request.signal.throwIfAborted()
    const deadline = new AbortController()
    const signal = AbortSignal.any([request.signal, deadline.signal])
    let timeout: ReturnType<typeof setTimeout> | null = setTimeout(() => {
      deadline.abort(Object.assign(new Error('gateway deadline exceeded'), { name: 'AbortError' }))
    }, timeoutMs)
    try {
      // The deadline is the gateway's contract (10s list / 15s thumb)
      // regardless of what the transport does with the signal (VAL-GW-014).
      const response = await withDeadline(this.transport({ ...request, signal }), timeoutMs, request.signal)
      if (headersOnly) {
        clearTimeout(timeout)
        timeout = null
      }
      return response
    } catch (err) {
      if (request.signal.aborted) throw request.signal.reason
      if (isConnectError(err)) throw new NasUnreachableError(this.config.nasUrl, err)
      throw classifyTransportError(err, this.config.nasUrl)
    } finally {
      if (timeout !== null) clearTimeout(timeout)
    }
  }
}

/** Rejects with an AbortError-shaped error when the deadline passes first. */
function withDeadline<T>(promise: Promise<T>, ms: number, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort)
      reject(Object.assign(new Error('gateway deadline exceeded'), { name: 'AbortError' }))
    }, ms)
    const abort = (): void => {
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
      reject(signal.reason)
    }
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) abort()
    promise.then(
      (value) => {
        clearTimeout(timer)
        signal.removeEventListener('abort', abort)
        resolve(value)
      },
      (err: unknown) => {
        clearTimeout(timer)
        signal.removeEventListener('abort', abort)
        reject(err)
      },
    )
  })
}

function makePool(config: GatewayConfig): Pool {
  const origin = new URL(config.nasUrl).origin
  let ca: Buffer | undefined
  if (config.nasCaFile !== undefined) ca = readFileSync(config.nasCaFile)
  const rejectUnauthorized = ca !== undefined ? undefined : !config.nasTlsInsecure
  const connect = ca !== undefined ? { ca, rejectUnauthorized: true } : { rejectUnauthorized }
  return new Pool(origin, {
    connections: 64,
    keepAliveTimeout: 30_000,
    keepAliveMaxTimeout: 60_000,
    connect,
  })
}

function makePoolTransport(pool: Pool): DsmTransport {
  return async (request) => {
    const method = request.method ?? 'POST'
    const response = await pool.request({
      method,
      path: request.path,
      ...(method === 'POST'
        ? { body: request.body, headers: { 'content-type': 'application/x-www-form-urlencoded' } }
        : request.range !== undefined || request.ifRange !== undefined
          ? {
              headers: {
                ...(request.range !== undefined ? { range: request.range } : {}),
                ...(request.ifRange !== undefined ? { 'if-range': request.ifRange } : {}),
              },
            }
          : {}),
      signal: request.signal,
    })
    const metadata = {
      statusCode: response.statusCode,
      contentType: response.headers['content-type']?.toString(),
      contentDisposition: response.headers['content-disposition']?.toString(),
      contentLength: response.headers['content-length']?.toString(),
      contentRange: response.headers['content-range']?.toString(),
      acceptRanges: response.headers['accept-ranges']?.toString(),
      etag: response.headers.etag?.toString(),
      lastModified: response.headers['last-modified']?.toString(),
    }
    if (request.streamResponse) {
      return { ...metadata, body: Buffer.alloc(0), bodyStream: response.body }
    }
    return { ...metadata, body: Buffer.from(await response.body.arrayBuffer()) }
  }
}
