import { randomBytes } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import { GatewayError, VALIDATION_COPY } from '../errors.js'
import {
  CNS_COOKIE,
  DID_COOKIE,
  DID_COOKIE_MAX_AGE,
  SESSION_COOKIE,
  parseCookies,
  serializeCookie,
} from '../sessions.js'

/**
 * POST /api/login and POST /api/logout (PRD §8.3).
 *
 * Login maps the NAS session into the gateway: the browser gets one signed
 * HttpOnly cookie; `{ sid, did }` stays in gateway memory. 「记住此设备」
 * stores the did in a second HttpOnly 30-day cookie. Errors map to the exact
 * PRD §5.1 copy table (never 未知错误).
 */

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== ''
}

export default async function authRoutes(app: FastifyInstance): Promise<void> {
  app.post('/api/login', async (request, reply) => {
    const body = (request.body ?? {}) as Record<string, unknown>
    const account = typeof body.account === 'string' ? body.account.trim() : ''
    const password = typeof body.password === 'string' ? body.password : ''
    if (account === '' || password === '') {
      // Validation 400s never reach the NAS (VAL-AUTH-019).
      throw new GatewayError(400, VALIDATION_COPY)
    }

    const cookies = parseCookies(request.headers.cookie)
    const rememberedDid = app.sessions.verifyRememberCookie(cookies[DID_COOKIE])
    const otp = isNonEmptyString(body.otp) ? body.otp.trim() : undefined
    const remember = body.remember === true

    const { sid, did } = await app.dsm.login({
      account,
      password,
      signal: request.workSignal,
      otp,
      deviceId: rememberedDid ?? undefined,
    })

    // VAL-AUTH-023: a presented session is replaced, not accumulated.
    app.sessions.destroySession(cookies[SESSION_COOKIE])
    // Per-session cache namespace (audit issue 2): an opaque token the browser
    // stamps onto thumbnail URLs so an account switch cannot reuse another
    // account's browser-cached image. Readable by JS (not a credential).
    const cacheNs = randomBytes(12).toString('base64url')
    const cookies_out = [
      serializeCookie(SESSION_COOKIE, app.sessions.createSession({ sid, did, cacheNs }), { maxAge: app.sessions.cookieMaxAge }),
      serializeCookie(CNS_COOKIE, cacheNs, { httpOnly: false, maxAge: app.sessions.cookieMaxAge }),
    ]
    if (remember && did !== undefined) {
      cookies_out.push(
        serializeCookie(DID_COOKIE, app.sessions.signRememberCookie(did), { maxAge: DID_COOKIE_MAX_AGE }),
      )
    }
    reply.header('set-cookie', cookies_out)
    request.log.info({ event: 'auth.login', result: 'ok' }, 'auth.login')
    return reply.code(204).send()
  })

  app.post('/api/logout', async (request, reply) => {
    const cookies = parseCookies(request.headers.cookie)
    const session = app.sessions.resolveSession(cookies[SESSION_COOKIE])
    if (session !== null) {
      try {
        await app.dsm.logout(session.sid, request.workSignal)
      } catch {
        // Logout never fails for the user: the gateway session is torn down
        // regardless; a NAS-side 119/unreachable only means the sid dies by
        // itself (TTL) — nothing reuses it afterwards.
        request.log.warn({ event: 'auth.logout', result: 'nas-error' }, 'auth.logout.nas-error')
      }
      app.sessions.destroySession(cookies[SESSION_COOKIE])
    }
    reply.header('set-cookie', [
      serializeCookie(SESSION_COOKIE, '', { expire: true }),
      serializeCookie(CNS_COOKIE, '', { expire: true, httpOnly: false }),
    ])
    request.log.info({ event: 'auth.logout', result: 'ok' }, 'auth.logout')
    return reply.code(204).send()
  })
}
