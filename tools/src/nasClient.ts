/**
 * Minimal DSM client for tooling (login recipe per architecture §4 —
 * live-verified). Read methods + FileStation.Upload only; every write target
 * is path-confined to the test account's `/home` (paths.ts).
 *
 * Security rules baked in:
 *  - login NEVER sends a `session` param (named sessions → 402 for this account)
 *  - login sends `enable_device_token=yes`; the returned `did` is persisted
 *    locally (gitignored) so later logins skip OTP entirely
 *  - TOTP windows are tried in the order +1, 0, +2 (NAS clock ahead quirk)
 *  - error messages never contain URLs, sid, password, OTP or did
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Agent, setGlobalDispatcher } from 'undici'

import type { NasToolConfig } from './config.js'
import { assertTestHomePath } from './upload/paths.js'
import { TOTP_WINDOW_ORDER, totpCodeAt } from './totpCore.js'

const DEVICE_NAME = 'SynPhoNeo'
const AUTH_API = 'SYNO.API.Auth'
const AUTH_VERSION = 6
/**
 * FileStation.Upload version — v2, deliberately. On this DSM build v3 breaks
 * `overwrite=true` (error 414 even when the target exists); v2 honors it.
 */
const FILESTATION_UPLOAD_VERSION = 2
/** FileStation.Rename version (2 = DSM 6.0+ API; live-confirmed 2026-09-08). */
const FILESTATION_RENAME_VERSION = 2

/** Strips anything URL-shaped or credential-shaped from an error message. */
export function sanitizeMessage(message: string): string {
  return message
    .replace(/https?:\/\/\S+/g, '<nas>')
    .replace(/\b(sid|passwd|password|otp_code|device_id)=[^\s&]+/gi, '$1=<redacted>')
}

export class NasError extends Error {
  constructor(
    public readonly api: string,
    public readonly method: string,
    public readonly code: number,
  ) {
    super(`${api} ${method} failed (code ${code})`)
    this.name = 'NasError'
  }
}

export interface FolderEntry {
  name: string
  path: string
}

export interface DidState {
  did: string
  deviceName: string
  updatedAt: string
}

export interface NasClientOptions {
  /** Override for unit tests / custom state locations. */
  didStateFile?: string
  /** Pre-seeded device token (tests); skips the state file. */
  did?: string
  fetchImpl?: typeof fetch
}

export class NasClient {
  private sid: string | null = null
  private did: string | null
  private readonly fetchImpl: typeof fetch
  private readonly didStateFile: string

  constructor(
    private readonly config: NasToolConfig,
    options: NasClientOptions = {},
  ) {
    this.did = options.did ?? null
    this.didStateFile = options.didStateFile ?? join(import.meta.dirname, '..', '..', '.fixtures', 'nas-did.json')
    this.fetchImpl = options.fetchImpl ?? fetch
    if (config.tlsInsecure) {
      // Global dispatcher (process-local): the package-installed undici fetch
      // would otherwise not see per-request dispatchers — and global fetch +
      // global FormData must stay in the same realm for multipart bodies.
      setGlobalDispatcher(new Agent({ connect: { rejectUnauthorized: false } }))
    }
  }

  // ---- did state (gitignored; never logged) --------------------------------

  private readDidState(): string | null {
    if (this.did) return this.did
    try {
      if (!existsSync(this.didStateFile)) return null
      const parsed = JSON.parse(readFileSync(this.didStateFile, 'utf8')) as DidState
      return typeof parsed.did === 'string' && parsed.did.length > 0 ? parsed.did : null
    } catch {
      return null
    }
  }

  private saveDidState(did: string): void {
    this.did = did
    try {
      mkdirSync(join(this.didStateFile, '..'), { recursive: true })
      const state: DidState = { did, deviceName: DEVICE_NAME, updatedAt: new Date().toISOString() }
      const tmp = `${this.didStateFile}.tmp`
      writeFileSync(tmp, JSON.stringify(state, null, 2))
      renameSync(tmp, this.didStateFile)
    } catch {
      // State persistence is best-effort — worst case the next login uses TOTP.
      this.did = did
    }
  }

  // ---- HTTP core -----------------------------------------------------------

  private async post(params: URLSearchParams, body?: FormData, timeoutMs = 30_000): Promise<{ success: boolean; data?: unknown; error?: { code: number } }> {
    const url = new URL('/webapi/entry.cgi', this.config.nasUrl)
    // _sid always rides in the query string (works for form-encoded AND
    // multipart bodies; the multipart path discards `params`).
    if (this.sid) url.searchParams.set('_sid', this.sid)
    try {
      const response = await this.fetchImpl(url, {
        method: 'POST',
        body: body ?? params,
        headers: body ? undefined : { 'Content-Type': 'application/x-www-form-urlencoded' },
        signal: AbortSignal.timeout(timeoutMs),
      } as Parameters<typeof fetch>[1])
      if (!response.ok) {
        throw new Error(`NAS returned HTTP ${response.status}`)
      }
      return (await response.json()) as { success: boolean; data?: unknown; error?: { code: number } }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      throw new Error(`NAS request failed: ${sanitizeMessage(msg)}`)
    }
  }

  private async call(api: string, version: number, method: string, params: Record<string, string | number | boolean | undefined>): Promise<unknown> {
    const search = new URLSearchParams({ api, version: String(version), method })
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined) search.set(key, String(value))
    }
    const json = await this.post(search)
    if (!json.success) {
      throw new NasError(api, method, json.error?.code ?? -1)
    }
    return json.data
  }

  // ---- auth ------------------------------------------------------------------

  private async authLogin(extra: Record<string, string>): Promise<{ sid: string; did?: string }> {
    const data = (await this.call(AUTH_API, AUTH_VERSION, 'login', {
      account: this.config.account,
      passwd: this.config.password,
      format: 'sid',
      ...extra,
      // NOTE: deliberately NO `session` parameter — named sessions 402.
    })) as { sid?: string; did?: string }
    if (!data?.sid) throw new Error('login response missing sid')
    this.sid = data.sid
    return { sid: data.sid, did: data.did }
  }

  /**
   * Logs in per the verified recipe. Tries the saved device token first
   * (OTP-free), falling back to TOTP windows +1 / 0 / +2. Bounded attempts —
   * never brute-force (DSM auto-block risk).
   */
  async login(): Promise<{ usedDeviceToken: boolean }> {
    const savedDid = this.readDidState()
    if (savedDid) {
      try {
        await this.authLogin({ device_id: savedDid, device_name: DEVICE_NAME })
        this.did = savedDid // remember for currentDid() (output scrubbing)
        return { usedDeviceToken: true }
      } catch (err) {
        // Token rejected (revoked / account change) → exactly one TOTP fallback.
        if (!(err instanceof NasError)) throw err
        if (![400, 403, 404].includes(err.code)) throw err
      }
    }

    let lastError: unknown
    for (const offset of TOTP_WINDOW_ORDER) {
      const otp = totpCodeAt(this.config.totpSecret, offset)
      try {
        const { did } = await this.authLogin({
          otp_code: otp,
          enable_device_token: 'yes',
          device_name: DEVICE_NAME,
        })
        if (did) this.saveDidState(did)
        return { usedDeviceToken: false }
      } catch (err) {
        // 404 = wrong OTP → try the next window; anything else is fatal.
        if (err instanceof NasError && err.code === 404) {
          lastError = err
          continue
        }
        throw err
      }
    }
    throw lastError ?? new Error('login failed: all TOTP windows rejected')
  }

  async logout(): Promise<void> {
    if (!this.sid) return
    try {
      await this.call(AUTH_API, AUTH_VERSION, 'logout', {})
    } finally {
      this.sid = null
    }
  }

  // ---- API.Info (read) -------------------------------------------------------

  async apiInfo(query: string): Promise<unknown> {
    return this.call('SYNO.API.Info', 1, 'query', { query })
  }

  // ---- FileStation (the ONLY write surface: Upload into the test home) -------

  /** Uploads one file into `dir` (must be inside the test home). */
  async uploadFile(dir: string, filename: string, bytes: Uint8Array, mtimeSec: number): Promise<void> {
    assertTestHomePath(dir)
    const form = new FormData()
    form.set('api', 'SYNO.FileStation.Upload')
    form.set('version', String(FILESTATION_UPLOAD_VERSION))
    form.set('method', 'upload')
    form.set('path', dir)
    form.set('create_parents', 'true')
    form.set('overwrite', 'true')
    form.set('mtime', String(mtimeSec))
    form.append('file', new Blob([bytes as BlobPart]), filename)
    const json = await this.post(new URLSearchParams(), form, 120_000)
    if (!json.success) {
      throw new NasError('SYNO.FileStation.Upload', 'upload', json.error?.code ?? -1)
    }
  }

  async listFolder(folderPath: string, offset = 0, limit = 1000): Promise<{ files: FolderEntry[]; total: number | null }> {
    const data = (await this.call('SYNO.FileStation.List', 2, 'list', {
      folder_path: folderPath,
      offset,
      limit,
      pattern: '*',
    })) as { files?: Array<{ name?: string; path?: string }>; total?: number }
    const files = (data.files ?? [])
      .filter((f): f is { name: string; path: string } => typeof f.name === 'string' && typeof f.path === 'string')
      .map((f) => ({ name: f.name, path: f.path }))
    return { files, total: typeof data.total === 'number' ? data.total : null }
  }

  // ---- SYNO.Foto reads (thumbnail-readiness monitor) --------------------------

  /** `SYNO.Foto.Browse.Unit get_thumbnail_status` — candidate readiness check. */
  async getThumbnailStatus(version: number, folderId: number): Promise<unknown> {
    return this.call('SYNO.Foto.Browse.Unit', version, 'get_thumbnail_status', { id: folderId })
  }

  async listPhotoFolders(offset = 0, limit = 1000): Promise<unknown> {
    return this.call('SYNO.Foto.Browse.Folder', 2, 'list', { id: 0, offset, limit })
  }

  // ---- probe support (raw envelopes + binary endpoints) ----------------------
  //
  // The M0 probe kit needs the FULL response envelope (including success:false
  // error codes), wall-clock timings, and binary endpoints (Thumbnail /
  // Download / Streaming). Secrets never appear in any returned error text —
  // sanitizeMessage() scrubs them — and callers must never log raw values.

  /** Current session sid, for stale-session probes and output scrubbing ONLY. */
  currentSid(): string | null {
    return this.sid
  }

  /** Current device token, for output scrubbing ONLY (never logged). */
  currentDid(): string | null {
    return this.did
  }

  /**
   * Probe call: returns the raw JSON envelope (success:false included) plus
   * the elapsed time. Does NOT throw on API-level errors — the caller decides
   * what an error code means. Transport failures still throw (sanitized).
   *
   * Scalar params are sent as-is; arrays/objects are JSON-encoded per the DSM
   * convention (`sort_by="takentime"`, `rating=[1,2]`).
   */
  async callRaw(
    api: string,
    version: number,
    method: string,
    params: Record<string, string | number | boolean | object | null | undefined> = {},
    options: { timeoutMs?: number } = {},
  ): Promise<{ json: { success: boolean; data?: unknown; error?: { code: number } }; elapsedMs: number }> {
    const search = new URLSearchParams({ api, version: String(version), method })
    for (const [key, value] of Object.entries(params)) {
      if (value === undefined) continue
      search.set(key, encodeParam(value))
    }
    const started = performance.now()
    const json = await this.post(search, undefined, options.timeoutMs ?? 30_000)
    return { json, elapsedMs: Math.round(performance.now() - started) }
  }

  /**
   * Binary endpoint call (Thumbnail get / Download download / Streaming
   * streaming): GETs entry.cgi with the given params (plus `_sid` in the URL —
   * the exact pattern the gateway will use) and returns status, headers and
   * the body bytes (capped). Never throws on HTTP error statuses — the probe
   * records them.
   */
  async fetchRaw(
    api: string,
    version: number,
    method: string,
    params: Record<string, string | number | boolean | object | null | undefined> = {},
    options: { timeoutMs?: number; maxBytes?: number } = {},
  ): Promise<{ status: number; headers: Record<string, string>; bytes: Uint8Array; truncated: boolean; elapsedMs: number }> {
    const url = new URL('/webapi/entry.cgi', this.config.nasUrl)
    url.searchParams.set('api', api)
    url.searchParams.set('version', String(version))
    url.searchParams.set('method', method)
    for (const [key, value] of Object.entries(params)) {
      if (value === undefined) continue
      url.searchParams.set(key, encodeParam(value))
    }
    if (this.sid) url.searchParams.set('_sid', this.sid)

    const maxBytes = options.maxBytes ?? 10 * 1024 * 1024
    const started = performance.now()
    try {
      const response = await this.fetchImpl(url, {
        method: 'GET',
        signal: AbortSignal.timeout(options.timeoutMs ?? 60_000),
      } as Parameters<typeof fetch>[1])
      const headers: Record<string, string> = {}
      response.headers.forEach((v, k) => {
        headers[k] = v
      })
      const declared = Number(response.headers.get('content-length') ?? '0')
      if (declared > maxBytes) {
        // Body too large to capture — return headers only.
        return { status: response.status, headers, bytes: new Uint8Array(0), truncated: true, elapsedMs: Math.round(performance.now() - started) }
      }
      const buf = new Uint8Array(await response.arrayBuffer())
      return {
        status: response.status,
        headers,
        bytes: buf.length > maxBytes ? buf.subarray(0, maxBytes) : buf,
        truncated: buf.length > maxBytes,
        elapsedMs: Math.round(performance.now() - started),
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      throw new Error(`NAS binary request failed: ${sanitizeMessage(msg)}`)
    }
  }

  /**
   * Probe-only: one raw call with an EXPLICIT sid (stale-session / 119
   * probes). The client's own session state is untouched. The sid argument is
   * a secret — callers must never record or log it.
   */
  async callWithSid(
    sid: string,
    api: string,
    version: number,
    method: string,
    params: Record<string, string | number | boolean | object | null | undefined> = {},
    timeoutMs?: number,
  ): Promise<{ json: { success: boolean; data?: unknown; error?: { code: number } }; elapsedMs: number }> {
    const previous = this.sid
    this.sid = sid
    try {
      return await this.callRaw(api, version, method, params, { timeoutMs })
    } finally {
      this.sid = previous
    }
  }

  /**
   * `SYNO.FileStation.CreateFolder create` — the single non-Upload write the
   * mission allows (empty-folder probe fixture). Path-confined like uploads.
   * Returns the created paths on success; throws NasError otherwise.
   */
  async createFolder(folderPath: string, name: string): Promise<string[]> {
    assertTestHomePath(folderPath === '/home' ? `${folderPath}/` : folderPath)
    const created = `${folderPath}/${name}`
    assertTestHomePath(created)
    const json = (await this.call('SYNO.FileStation.CreateFolder', 2, 'create', {
      folder_path: folderPath,
      name,
    })) as { paths?: string[] }
    return json.paths ?? [created]
  }

  /**
   * `SYNO.FileStation.Delete start` — cleanup of files/folders THIS tooling
   * created (mission boundary: exact-path, test-home-confined, cleanup only).
   */
  async deletePathExact(remotePath: string): Promise<void> {
    assertTestHomePath(remotePath)
    await this.call('SYNO.FileStation.Delete', 2, 'start', { path: remotePath })
  }

  /**
   * `SYNO.FileStation.Rename` — renames an entry within its parent folder
   * (mission boundary: source must be inside the test home). THE working
   * move primitive on this DSM: CopyMove.start is rejected with 400 for this
   * non-admin account on every documented param shape/transport/version,
   * while Rename with the identical encoding works (relocation 2026-09-08).
   * Same-parent renames are instant; used by relocate.ts to swap the seeded
   * root into the Photos-indexed home folder.
   */
  async renamePath(remotePath: string, newName: string): Promise<void> {
    assertTestHomePath(remotePath)
    if (newName.includes('/') || newName.includes('\\') || newName.includes('\0') || newName === '.' || newName === '..') {
      throw new Error(`rename: rejected new name: ${JSON.stringify(newName.slice(0, 40))}`)
    }
    await this.call('SYNO.FileStation.Rename', FILESTATION_RENAME_VERSION, 'rename', {
      path: JSON.stringify([remotePath]),
      name: JSON.stringify([newName]),
    })
  }
}

/**
 * DSM parameter encoding: scalars plain, arrays/objects as JSON literals
 * (`rating=[1,2]`, `sort_by="takentime"`). Canonical form per research §1.
 */
export function encodeParam(value: string | number | boolean | object | null): string {
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' || value === null) {
    return String(value)
  }
  return JSON.stringify(value)
}
