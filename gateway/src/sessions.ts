import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

/**
 * Gateway session store (PRD §5.1): the browser holds a signed, HttpOnly
 * gateway cookie; the gateway maps it to the NAS credentials `{ sid, did }`
 * in memory only. The NAS sid never reaches the browser (architecture §1).
 */

export const SESSION_COOKIE = 'spn_session'
export const DID_COOKIE = 'spn_did'
/** 30 days, PRD §5.1 「记住此设备」. */
export const DID_COOKIE_MAX_AGE = 30 * 24 * 60 * 60

export interface SessionData {
  sid: string
  did?: string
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
  private readonly sessions = new Map<string, SessionData>()

  constructor(private readonly secret: string) {}

  /** Creates a session and returns the signed cookie value (`id.sig`). */
  createSession(data: SessionData): string {
    const id = randomBytes(24).toString('base64url')
    this.sessions.set(id, data)
    return `${id}.${sign(id, this.secret)}`
  }

  resolveSession(cookieValue: string | undefined): SessionData | null {
    const id = verifySigned(cookieValue, this.secret)
    if (id === null) return null
    return this.sessions.get(id) ?? null
  }

  /** Destroys the session if the cookie is valid; true when one was removed. */
  destroySession(cookieValue: string | undefined): boolean {
    const id = verifySigned(cookieValue, this.secret)
    if (id === null) return false
    return this.sessions.delete(id)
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
  opts: { maxAge?: number; expire?: boolean } = {},
): string {
  const parts = [`${name}=${value}`, 'Path=/', 'HttpOnly', 'SameSite=Lax']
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
