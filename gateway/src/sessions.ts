import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

/**
 * Gateway session store (PRD §5.1): the browser holds a signed, HttpOnly
 * gateway cookie; the gateway maps it to the NAS credentials `{ sid, did }`
 * in memory, optionally persisted encrypted on disk. The NAS sid never reaches the browser (architecture §1).
 */

export const SESSION_COOKIE = 'spn_session'
export const DID_COOKIE = 'spn_did'
/**
 * Readable (non-HttpOnly) per-session cache namespace (audit issue 2). The
 * browser stamps it onto thumbnail URLs so a shared browser cannot reuse
 * another account's cached image; it is opaque, never the NAS sid, and grants
 * no access on its own (every media request still needs the session cookie).
 */
export const CNS_COOKIE = 'spn_cns'
/** 30 days, PRD §5.1 「记住此设备」. */
export const DID_COOKIE_MAX_AGE = 30 * 24 * 60 * 60

export interface SessionData {
  sid: string
  did?: string
  /**
   * Opaque gateway cache namespace. Optional on input (createSession
   * generates one when absent); always present on a resolved session. Never
   * the NAS sid — caches are namespaced so one account can never read another
   * account's cached facets, buckets, thumb bytes or asset-side metadata
   * (2026-09-10 audit issue 2).
   */
  cacheNs?: string
}

/** A session restored from a valid cookie — `cacheNs` is always present. */
export interface ResolvedSession extends SessionData {
  cacheNs: string
}

function sign(payload: string, secret: string): string {
  return createHmac('sha256', secret).update(payload).digest('base64url')
}

/** Returns the signed payload when the signature matches, else null. */
function verifySigned(value: string | undefined, secret: string): string | null {
  if (value === undefined || value === '') return null
  const dot = value.lastIndexOf('.')
  if (dot <= 0) return null
  const payload = value.slice(0, dot)
  const given = Buffer.from(value.slice(dot + 1))
  const expected = Buffer.from(sign(payload, secret))
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
  return payload
}

export class SessionStore {
  private readonly sessions = new Map<string, SessionData & { cacheNs: string; lastAccess: number }>()
  /** Monotonic clock: Date.now() has ms granularity — same-ms touches would
   *  tie in the LRU eviction and wrongly drop a JUST-TOUCHED session. Every
   *  stamp is strictly newer than the previous one, so LRU is deterministic. */
  private lastStamp = 0
  private lastSaved = 0

  constructor(
    private readonly secret: string,
    private readonly opts: { maxAgeMs?: number; maxSize?: number; file?: string } = {},
  ) {
    if (opts.file === undefined) return
    let bytes: Buffer
    try { bytes = readFileSync(opts.file) } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
      throw error
    }
    // Authentication rejects tampering or a changed signing/encryption secret.
    const decipher = createDecipheriv('aes-256-gcm', this.key(), bytes.subarray(0, 12))
    decipher.setAuthTag(bytes.subarray(12, 28))
    const entries = JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8')) as Array<[string, SessionData & { cacheNs: string; lastAccess: number }]>
    for (const [id, entry] of entries.slice(-(opts.maxSize ?? 1000))) {
      if (typeof id !== 'string' || typeof entry.sid !== 'string' || typeof entry.cacheNs !== 'string' || !Number.isFinite(entry.lastAccess)) {
        throw new Error('Invalid persisted session data')
      }
      this.sessions.set(id, entry)
    }
    this.sweepExpired()
  }

  private key(): Buffer {
    return createHash('sha256').update('synphoneo-session-store:').update(this.secret).digest()
  }

  /** Atomic encrypted snapshot; login/logout persist immediately, activity at most once/minute. */
  flush(): void {
    if (this.opts.file === undefined) return
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', this.key(), iv)
    const body = Buffer.concat([cipher.update(JSON.stringify([...this.sessions])), cipher.final()])
    mkdirSync(dirname(this.opts.file), { recursive: true, mode: 0o700 })
    const temp = `${this.opts.file}.tmp`
    writeFileSync(temp, Buffer.concat([iv, cipher.getAuthTag(), body]), { mode: 0o600 })
    renameSync(temp, this.opts.file)
    this.lastSaved = Date.now()
  }

  get cookieMaxAge(): number {
    return Math.ceil((this.opts.maxAgeMs ?? 24 * 60 * 60 * 1000) / 1000)
  }

  private stamp(): number {
    const t = Date.now()
    this.lastStamp = Math.max(t, this.lastStamp + 1)
    return this.lastStamp
  }

  /** Creates a session and returns the signed cookie value (`id.sig`). */
  createSession(data: SessionData): string {
    this.sweepExpired()
    const id = randomBytes(24).toString('base64url')
    // The cache namespace is per session: switching accounts must never
    // observe a previous account's cached facets/buckets/thumb bytes.
    const cacheNs = data.cacheNs ?? randomBytes(12).toString('base64url')
    this.sessions.set(id, { ...data, cacheNs, lastAccess: this.stamp() })
    const maxSize = this.opts.maxSize ?? 1000
    // Abandoned sessions (logins without logout) must not grow memory
    // unbounded: when the cap is hit, evict the least-recently-used entry
    // (misc-gateway-nits #2). Map preserves insertion order, but LRU needs
    // re-insertion on access — evict by scanning for the oldest lastAccess.
    if (this.sessions.size > maxSize) {
      let oldestId: string | null = null
      let oldestAt = Number.POSITIVE_INFINITY
      for (const [sid, entry] of this.sessions) {
        if (entry.lastAccess < oldestAt) {
          oldestAt = entry.lastAccess
          oldestId = sid
        }
      }
      if (oldestId !== null) this.sessions.delete(oldestId)
    }
    this.flush()
    return `${id}.${sign(id, this.secret)}`
  }

  resolveSession(cookieValue: string | undefined): ResolvedSession | null {
    this.sweepExpired()
    const id = verifySigned(cookieValue, this.secret)
    if (id === null) return null
    const entry = this.sessions.get(id)
    if (entry === undefined) return null
    // Sliding TTL: refresh the last-access stamp so an active user's session
    // never expires under them.
    entry.lastAccess = this.stamp()
    if (Date.now() - this.lastSaved >= 60_000) this.flush()
    const { lastAccess: _stamp, ...data } = entry
    return data
  }

  /** Destroys the session if the cookie is valid; true when one was removed. */
  destroySession(cookieValue: string | undefined): boolean {
    const id = verifySigned(cookieValue, this.secret)
    if (id === null) return false
    const deleted = this.sessions.delete(id)
    if (deleted) this.flush()
    return deleted
  }

  /**
   * Drops sessions idle for longer than the max age (default 24 h). Lazy
   * sweep on create/resolve — no timer, no unbounded growth between calls.
   */
  private sweepExpired(): void {
    const maxAgeMs = this.opts.maxAgeMs ?? 24 * 60 * 60 * 1000
    if (maxAgeMs <= 0) return
    const cutoff = this.stamp() - maxAgeMs
    for (const [id, entry] of this.sessions) {
      if (entry.lastAccess < cutoff) this.sessions.delete(id)
    }
  }

  signRememberCookie(did: string): string {
    return `${did}.${sign(did, this.secret)}`
  }

  verifyRememberCookie(cookieValue: string | undefined): string | null {
    return verifySigned(cookieValue, this.secret)
  }
}

export function serializeCookie(
  name: string,
  value: string,
  opts: { maxAge?: number; expire?: boolean; httpOnly?: boolean } = {},
): string {
  const parts = [`${name}=${value}`, 'Path=/', 'SameSite=Lax']
  if (opts.httpOnly !== false) parts.push('HttpOnly')
  if (opts.expire === true) parts.push('Max-Age=0')
  else if (opts.maxAge !== undefined) parts.push(`Max-Age=${opts.maxAge}`)
  return parts.join('; ')
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  if (header === undefined) return out
  for (const pair of header.split(';')) {
    const eq = pair.indexOf('=')
    if (eq <= 0) continue
    out[pair.slice(0, eq).trim()] = pair.slice(eq + 1).trim()
  }
  return out
}
