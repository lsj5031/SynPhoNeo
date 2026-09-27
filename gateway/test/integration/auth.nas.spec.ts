import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { loadConfig } from '../../src/config.js'
import { buildApp } from '../../src/server.js'
import { CNS_COOKIE, DID_COOKIE, SESSION_COOKIE } from '../../src/sessions.js'
import { captureLogs } from '../unit/helpers/fakeDsm.js'

/**
 * Real-NAS integration tests (integration project = single-fork, serialized).
 *
 * Login presents the SAVED device token from `.fixtures/nas-did.json`
 * (gitignored, written by the tools package on its first TOTP login) as the
 * gateway's did cookie — exactly what a browser holds after 「记住此设备」 —
 * so no human OTP and no TOTP generation happens in the gateway test suite.
 * If that file is missing, run `pnpm --filter synphoneo-tools totp login`
 * once to seed it.
 *
 * Discipline: every test logs its sessions out (always), one wrong-password
 * attempt only (DSM auto-block risk), and no secret is ever printed — the
 * assertions below read values from the gitignored did file / env purely to
 * negative-grep them from captured logs and responses.
 */

const didFile = join(import.meta.dirname, '../../../.fixtures/nas-did.json')
const deviceDid: string | null = existsSync(didFile)
  ? (JSON.parse(readFileSync(didFile, 'utf8')) as { did?: string }).did ?? null
  : null

const account = process.env.NAS_ACCOUNT ?? ''
const password = process.env.NAS_PASSWORD ?? ''
const runnable = deviceDid !== null && account !== '' && password !== ''

const capture = captureLogs()
const app = buildApp(loadConfig(), { logStream: capture.stream })

type InjectResponse = Awaited<ReturnType<typeof app.inject>>

function setCookies(res: InjectResponse): string[] {
  const header = res.headers['set-cookie']
  if (header === undefined) return []
  return Array.isArray(header) ? header.map(String) : [String(header)]
}

function sessionCookieOf(res: InjectResponse): string | null {
  const found = setCookies(res).find((c) => c.startsWith(`${SESSION_COOKIE}=`))
  return found ? found.slice(SESSION_COOKIE.length + 1).split(';')[0] : null
}

async function login(options: { remember?: boolean; password?: string; withDid?: boolean; sessionCookie?: string } = {}): Promise<InjectResponse> {
  const cookieParts: string[] = []
  // Present the remembered-device cookie like a browser would (VAL-AUTH-010
  // mechanics) — the gateway then logs in with device_id, no OTP.
  if (deviceDid !== null && options.withDid !== false) {
    cookieParts.push(`${DID_COOKIE}=${app.sessions.signRememberCookie(deviceDid)}`)
  }
  if (options.sessionCookie !== undefined) {
    cookieParts.push(`${SESSION_COOKIE}=${options.sessionCookie}`)
  }
  return app.inject({
    method: 'POST',
    url: '/api/login',
    ...(cookieParts.length > 0 ? { headers: { cookie: cookieParts.join('; ') } } : {}),
    payload: {
      account,
      password: options.password ?? password,
      ...(options.remember === true ? { remember: true } : {}),
    },
  })
}

async function logout(cookie: string | null): Promise<InjectResponse> {
  return app.inject({
    method: 'POST',
    url: '/api/logout',
    ...(cookie !== null ? { headers: { cookie: `${SESSION_COOKIE}=${cookie}` } } : {}),
  })
}

function logoutLogCount(from: number): number {
  return capture
    .lines()
    .slice(from)
    .filter((line) => line.api === 'SYNO.API.Auth' && line.method === 'logout').length
}

const d = runnable ? describe : describe.skip

d('gateway auth routes against the REAL NAS', () => {
  beforeAll(async () => {
    // API.Info is cached at startup (PRD §8.2); the app stays resilient if it
    // fails, but here the NAS is expected to be reachable.
    await app.dsm.initApiInfo()
  }, 30_000)

  afterAll(async () => {
    await app.dsm.close()
  })

  it('device-token login → 204 + session and cache-namespace cookies (VAL-AUTH-003)', { timeout: 60_000 }, async () => {
    const res = await login()
    expect(res.statusCode).toBe(204)
    expect(res.body).toBe('')
    const cookies = setCookies(res)
    expect(cookies).toHaveLength(2)
    const session = cookies.find((cookie) => cookie.startsWith(`${SESSION_COOKIE}=`))
    const cacheNamespace = cookies.find((cookie) => cookie.startsWith(`${CNS_COOKIE}=`))
    expect(session).toBeDefined()
    expect(session).toContain('HttpOnly')
    expect(cacheNamespace).toBeDefined()
    expect(cacheNamespace).not.toContain('HttpOnly')
    // The gateway cookie is its own signed value — never a NAS sid/did:
    const value = sessionCookieOf(res) ?? ''
    expect(value).not.toBe(deviceDid)
    expect(value).toContain('.')

    await logout(sessionCookieOf(res))
  })

  it('two concurrent logins are independent gateway sessions (VAL-AUTH-016 gateway leg)', { timeout: 90_000 }, async () => {
    const res1 = await login()
    const res2 = await login()
    expect(res1.statusCode).toBe(204)
    expect(res2.statusCode).toBe(204)
    const cookie1 = sessionCookieOf(res1)
    const cookie2 = sessionCookieOf(res2)
    expect(cookie1).not.toBeNull()
    expect(cookie2).not.toBeNull()
    expect(cookie1).not.toBe(cookie2)

    // Both sessions are alive: each logout reaches the NAS (2 log lines).
    const before = capture.lines().length
    await logout(cookie1)
    await logout(cookie2)
    expect(logoutLogCount(before)).toBe(2)
  })

  it('re-login replaces the session: old cookie dead, new cookie live (VAL-AUTH-023 + VAL-AUTH-026)', { timeout: 90_000 }, async () => {
    const first = await login()
    const cookie1 = sessionCookieOf(first)
    expect(cookie1).not.toBeNull()

    // A browser re-login always presents its current cookie — replace, not
    // accumulate (VAL-AUTH-023).
    const second = await login({ sessionCookie: cookie1 ?? '' })
    const cookie2 = sessionCookieOf(second)
    expect(cookie2).not.toBeNull()
    expect(cookie2).not.toBe(cookie1)

    // Logout with the OLD cookie: the gateway session is gone — no NAS logout.
    const before = capture.lines().length
    const oldLogout = await logout(cookie1)
    expect(oldLogout.statusCode).toBe(204)
    expect(logoutLogCount(before)).toBe(0)

    // Logout with the NEW cookie: still alive — exactly one NAS logout.
    const before2 = capture.lines().length
    const newLogout = await logout(cookie2)
    expect(newLogout.statusCode).toBe(204)
    expect(logoutLogCount(before2)).toBe(1)
  })

  it('logout is idempotent and never 5xx (VAL-AUTH-024)', { timeout: 60_000 }, async () => {
    const res = await login()
    const cookie = sessionCookieOf(res)
    const first = await logout(cookie)
    expect(first.statusCode).toBe(204)
    const second = await logout(cookie)
    expect(second.statusCode).toBe(204)
    expect(second.statusCode < 500).toBe(true)
  })

  it('wrong password → 400 with the exact PRD copy, single attempt (VAL-AUTH-005 gateway leg)', { timeout: 60_000 }, async () => {
    const throwaway = `valpass-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const res = await login({ password: throwaway })
    expect(res.statusCode).toBe(400)
    expect(res.json()).toEqual({ code: 400, message: '账号或密码不对' })
  })

  it('log hygiene across the whole flow — no secrets ever (VAL-AUTH-018 / VAL-GW-025)', { timeout: 60_000 }, async () => {
    // One fresh successful login so this test's own window is covered too.
    const res = await login()
    await logout(sessionCookieOf(res))

    const text = capture.text()
    expect(text).not.toContain(password)
    expect(text).not.toContain(deviceDid ?? 'impossible-no-did')
    expect(text).not.toContain('passwd')
    expect(text).not.toContain('otp_code')
    expect(text).not.toContain('_sid=')
    expect(text).not.toContain('webapi/entry.cgi')
    // Positive: per-NAS-call lines carry API + duration + result (PRD §6.6).
    const dsmLines = capture.lines().filter((line) => typeof line.api === 'string')
    expect(dsmLines.length).toBeGreaterThanOrEqual(3)
    expect(dsmLines.every((line) => typeof line.durationMs === 'number')).toBe(true)
  })
})
