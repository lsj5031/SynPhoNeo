import { describe, expect, it } from 'vitest'
import { loadConfig } from '../../../src/config.js'
import { DsmClient } from '../../../src/dsm/client.js'
import { buildApp } from '../../../src/server.js'
import { CNS_COOKIE, DID_COOKIE, SESSION_COOKIE } from '../../../src/sessions.js'
import {
  captureLogs,
  createTransportDouble,
  silentLogger,
  type ScriptedStep,
} from '../helpers/fakeDsm.js'

const OK_LOGIN: ScriptedStep = {
  kind: 'json',
  envelope: { success: true, data: { sid: 'SIDVALUE', did: 'DIDVALUE' } },
}

function appWith(steps: ScriptedStep[] = [], logCapture?: ReturnType<typeof captureLogs>) {
  const double = createTransportDouble()
  double.enqueue(...steps)
  const config = loadConfig({ NAS_URL: 'https://nas.test:5001', LOG_LEVEL: 'silent' })
  const dsm = new DsmClient({ config, logger: silentLogger, transport: double.transport })
  const app = buildApp(config, {
    dsm,
    ...(logCapture ? { logStream: logCapture.stream } : {}),
  })
  return { app, double }
}

function setCookies(res: { headers: Record<string, unknown> }): string[] {
  const header = res.headers['set-cookie']
  if (header === undefined) return []
  return Array.isArray(header) ? header.map(String) : [String(header)]
}

function sessionCookieOf(res: { headers: Record<string, unknown> }): string | null {
  const found = setCookies(res).find((c) => c.startsWith(`${SESSION_COOKIE}=`))
  return found ? found.slice(SESSION_COOKIE.length + 1).split(';')[0] : null
}

async function injectLogin(
  app: ReturnType<typeof buildApp>,
  payload: Record<string, unknown>,
  cookie?: string,
) {
  return app.inject({
    method: 'POST',
    url: '/api/login',
    ...(cookie !== undefined ? { headers: { cookie: `${SESSION_COOKIE}=${cookie}` } } : {}),
    payload,
  })
}

describe('POST /api/login (VAL-AUTH-003)', () => {
  it('upgrades existing session cookies on metadata reads, but never renews revoked sessions', async () => {
    const { app } = appWith()
    app.get('/api/cookie-check', async () => ({ ok: true }))
    const cookie = app.sessions.createSession({ sid: 'SID', cacheNs: 'namespace' })
    const headers = { cookie: `${SESSION_COOKIE}=${cookie}` }
    const response = await app.inject({ url: '/api/cookie-check', headers })
    expect(setCookies(response)).toEqual([
      `${SESSION_COOKIE}=${cookie}; Path=/; SameSite=Lax; HttpOnly; Max-Age=86400`,
      `${CNS_COOKIE}=namespace; Path=/; SameSite=Lax; Max-Age=86400`,
    ])
    app.sessions.destroySession(cookie)
    expect(setCookies(await app.inject({ url: '/api/cookie-check', headers }))).toEqual([])
    await app.close()
  })

  it('returns exactly 204, empty body, an HttpOnly session cookie + a readable cache namespace, no secrets anywhere', async () => {
    const { app } = appWith([OK_LOGIN])
    const res = await injectLogin(app, { account: 'acct', password: 'pw' })

    expect(res.statusCode).toBe(204)
    expect(res.body).toBe('')

    const cookies = setCookies(res)
    expect(cookies).toHaveLength(2)
    const session = cookies.find((c) => c.startsWith(`${SESSION_COOKIE}=`))
    const cns = cookies.find((c) => c.startsWith(`${CNS_COOKIE}=`))
    expect(session).toBeDefined()
    expect(session).toContain('HttpOnly')
    expect(session).toContain('Max-Age=86400')
    expect(cns).toContain('Max-Age=86400')
    expect(session).not.toContain('Secure') // Plain-HTTP deployments must receive the session cookie.
    // The per-session cache namespace is JS-readable by design so the browser
    // can stamp it onto thumbnail URLs (audit issue 2); it is opaque and
    // grants no access on its own.
    expect(cns).toBeDefined()
    expect(cns).not.toContain('HttpOnly')

    // The NAS sid never reaches the browser (VAL-AUTH-017/VAL-GW-026):
    const flat = res.body + JSON.stringify(res.headers)
    expect(flat).not.toContain('SIDVALUE')
    expect(flat).not.toContain('DIDVALUE')
  })

  it('remember:true sets an HttpOnly 30-day did cookie; omitting it does not (VAL-AUTH-010)', async () => {
    const { app } = appWith([OK_LOGIN, OK_LOGIN])
    const withRemember = await injectLogin(app, { account: 'acct', password: 'pw', remember: true })
    const didCookie = setCookies(withRemember).find((c) => c.startsWith(`${DID_COOKIE}=`))
    expect(didCookie).toBeDefined()
    expect(didCookie).toContain('HttpOnly')
    expect(didCookie).toContain('Max-Age=2592000')

    const withoutRemember = await injectLogin(app, { account: 'acct', password: 'pw' })
    const without = setCookies(withoutRemember)
    expect(without.find((c) => c.startsWith(`${DID_COOKIE}=`))).toBeUndefined()
    expect(without).toHaveLength(2) // session + cache namespace, no did cookie
  })

  it('sends the VERIFIED login recipe: v6, format=sid, NO session param, device fields', async () => {
    const { app, double } = appWith([OK_LOGIN])
    await injectLogin(app, { account: 'acct', password: 'pw', otp: '987654' })

    expect(double.calls.length).toBe(1)
    expect(double.calls[0].path).toBe('/webapi/entry.cgi')
    const body = double.bodyOf(double.calls[0])
    expect(body.api).toBe('SYNO.API.Auth')
    expect(body.method).toBe('login')
    expect(body.version).toBe('6')
    expect(body.format).toBe('sid')
    expect(body.enable_device_token).toBe('yes')
    expect(body.device_name).toBe('SynPhoNeo')
    expect(body.otp_code).toBe('987654')
    // Named-session 402 quirk (architecture §4): never send `session`.
    expect('session' in body).toBe(false)
  })

  it('uses the remembered device token (no OTP) when the did cookie is present', async () => {
    const { app, double } = appWith([OK_LOGIN])
    const didCookie = app.sessions.signRememberCookie('DIDSTORED')
    await app.inject({
      method: 'POST',
      url: '/api/login',
      headers: { cookie: `${DID_COOKIE}=${didCookie}` },
      payload: { account: 'acct', password: 'pw' },
    })
    const body = double.bodyOf(double.calls[0])
    expect(body.device_id).toBe('DIDSTORED')
    expect(body.device_name).toBe('SynPhoNeo')
    expect('otp_code' in body).toBe(false)
  })
})

describe('login error mapping — exact PRD §5.1 copy (VAL-AUTH-005/006/007/008)', () => {
  it.each([
    [400, 400, '账号或密码不对'],
    [401, 401, '这个账号被停用了'],
    [402, 402, '这个账号没有 Photos 权限'],
    [403, 403, '需要两步验证码'],
    [404, 404, '验证码不对'],
    [406, 406, '这个账号强制两步验证，请填验证码'],
    [407, 407, '这个 IP 被 NAS 封了，去 DSM 控制面板解封'],
  ])('NAS auth error %i → HTTP %i with byte-exact copy', async (code, httpStatus, copy) => {
    const { app } = appWith([
      { kind: 'json', envelope: { success: false, error: { code } } },
    ])
    const res = await injectLogin(app, { account: 'acct', password: 'pw' })
    expect(res.statusCode).toBe(httpStatus)
    expect(res.json()).toEqual({ code, message: copy })
  })

  it('connection-refused → the unreachable copy with the configured address (VAL-AUTH-008/009)', async () => {
    const { app } = appWith([
      { kind: 'throw', error: Object.assign(new Error('connect ECONNREFUSED 10.0.0.1:5001'), { code: 'ECONNREFUSED' }) },
    ])
    const res = await injectLogin(app, { account: 'acct', password: 'pw' })
    expect(res.statusCode).toBe(502)
    expect(res.json()).toEqual({
      code: 502,
      message: '连不上 NAS（https://nas.test:5001），检查网关配置',
    })
    expect(res.body).not.toContain('ECONNREFUSED')
  })
})

describe('login validation — never reaches the NAS (VAL-AUTH-019)', () => {
  it.each([
    ['missing both', {}],
    ['missing account', { password: 'pw' }],
    ['missing password', { account: 'acct' }],
    ['blank account', { account: '   ', password: 'pw' }],
    ['empty password', { account: 'acct', password: '' }],
  ])('%s → 400 with the validation copy and zero NAS calls', async (_name, payload) => {
    const { app, double } = appWith([])
    const res = await injectLogin(app, payload)
    expect(res.statusCode).toBe(400)
    expect(res.json()).toEqual({ code: 400, message: '请填写账号和密码' })
    expect(double.calls.length).toBe(0)
  })

  it('keeps the error envelope shape uniform across every failure path', async () => {
    const cases: Array<[ScriptedStep, Record<string, unknown>, number]> = [
      [{ kind: 'json', envelope: { success: false, error: { code: 400 } } }, { account: 'a', password: 'b' }, 400],
      [{ kind: 'json', envelope: { success: false, error: { code: 404 } } }, { account: 'a', password: 'b', otp: '000000' }, 404],
      [{ kind: 'throw', error: Object.assign(new Error('x'), { code: 'ECONNREFUSED' }) }, { account: 'a', password: 'b' }, 502],
      [{ kind: 'json', envelope: { success: true, data: {} } }, { password: 'only-password' }, 400],
    ]
    for (const [step, payload, expectedStatus] of cases) {
      const { app } = appWith([step])
      const res = await injectLogin(app, payload)
      expect(res.statusCode).toBe(expectedStatus)
      const parsed = res.json() as Record<string, unknown>
      expect(Object.keys(parsed).sort()).toEqual(['code', 'message'])
      expect(typeof parsed.message).toBe('string')
      expect((parsed.message as string).length).toBeGreaterThan(0)
      expect(parsed.message).not.toContain('未知错误')
    }
  })
})

describe('session lifecycle (VAL-AUTH-023)', () => {
  it('re-login replaces the session: the old cookie is dead, the new one works', async () => {
    const { app, double } = appWith([OK_LOGIN, OK_LOGIN])
    const first = await injectLogin(app, { account: 'acct', password: 'pw' })
    const cookie1 = sessionCookieOf(first)
    expect(cookie1).not.toBeNull()

    const second = await injectLogin(app, { account: 'acct', password: 'pw' }, cookie1 ?? undefined)
    const cookie2 = sessionCookieOf(second)
    expect(cookie2).not.toBeNull()
    expect(cookie2).not.toBe(cookie1)

    expect(app.sessions.resolveSession(cookie1 ?? '')).toBeNull()
    expect(app.sessions.resolveSession(cookie2 ?? '')?.sid).toBe('SIDVALUE')
    expect(double.calls.length).toBe(2)
  })
})

describe('POST /api/logout (VAL-AUTH-024/026)', () => {
  it('logs the session out on the NAS, tears it down, and is idempotent', async () => {
    const { app, double } = appWith([OK_LOGIN])
    const loginRes = await injectLogin(app, { account: 'acct', password: 'pw' })
    const cookie = sessionCookieOf(loginRes) ?? ''

    const first = await app.inject({ method: 'POST', url: '/api/logout', headers: { cookie: `${SESSION_COOKIE}=${cookie}` } })
    expect(first.statusCode).toBe(204)
    expect(app.sessions.resolveSession(cookie)).toBeNull()
    expect(setCookies(first)).toHaveLength(2)
    for (const header of setCookies(first)) expect(header).toContain('Max-Age=0')

    // NAS logout was called with the sid in the query (never the body):
    const logoutCall = double.calls[1]
    expect(double.bodyOf(logoutCall).method).toBe('logout')
    expect(logoutCall.path).toContain('_sid=SIDVALUE')

    // Second call with the same (now dead) cookie: still 204, NO NAS call.
    const second = await app.inject({ method: 'POST', url: '/api/logout', headers: { cookie: `${SESSION_COOKIE}=${cookie}` } })
    expect(second.statusCode).toBe(204)
    expect(double.calls.length).toBe(2)
  })

  it('without a valid session makes no NAS call and still returns 204', async () => {
    const { app, double } = appWith([])
    const res = await app.inject({ method: 'POST', url: '/api/logout' })
    expect(res.statusCode).toBe(204)
    expect(double.calls.length).toBe(0)
  })

  it('survives a NAS failure: session still torn down, 204, never 5xx', async () => {
    const { app } = appWith([
      OK_LOGIN,
      { kind: 'throw', error: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }) },
    ])
    const loginRes = await injectLogin(app, { account: 'acct', password: 'pw' })
    const cookie = sessionCookieOf(loginRes) ?? ''
    const res = await app.inject({ method: 'POST', url: '/api/logout', headers: { cookie: `${SESSION_COOKIE}=${cookie}` } })
    expect(res.statusCode).toBe(204)
    expect(app.sessions.resolveSession(cookie)).toBeNull()
  })
})

describe('log hygiene over the whole auth flow (VAL-AUTH-018 / VAL-GW-025)', () => {
  it('no password/OTP/sid/did/NAS-URL in any log line; API+duration+result present', async () => {
    const capture = captureLogs()
    const double = createTransportDouble()
    double.enqueue(OK_LOGIN)
    double.enqueue({ kind: 'json', envelope: { success: false, error: { code: 400 } } })
    const config = loadConfig({ NAS_URL: 'https://nas.test:5001', LOG_LEVEL: 'info' })
    // dsmTransport (not a pre-built client): the DSM client logs through the
    // app's real pino logger so the capture exercises the actual pipeline.
    const app = buildApp(config, { dsmTransport: double.transport, logStream: capture.stream })

    await injectLogin(app, { account: 'acct', password: 'PWSECRET-ok', otp: '987654' })
    await injectLogin(app, { account: 'acct', password: 'PWSECRET-bad' })

    const text = capture.text()
    expect(text).not.toContain('PWSECRET-ok')
    expect(text).not.toContain('PWSECRET-bad')
    expect(text).not.toContain('987654')
    expect(text).not.toContain('SIDVALUE')
    expect(text).not.toContain('DIDVALUE')
    expect(text).not.toContain('https://nas.test:5001')
    expect(text).not.toContain('_sid=')
    expect(text).not.toContain('passwd')
    expect(text).not.toContain('otp_code')

    const lines = capture.lines()
    const dsmLines = lines.filter((l) => typeof l.api === 'string')
    expect(dsmLines.length).toBeGreaterThanOrEqual(2)
    for (const line of dsmLines) {
      expect(typeof line.durationMs).toBe('number')
      expect(line.result).toBeDefined()
    }
  })
})

describe('route surface guards', () => {
  it('unknown /api routes return a 404 JSON envelope (VAL-GW-001 groundwork)', async () => {
    const { app } = appWith([])
    const res = await app.inject({ method: 'GET', url: '/api/unknown' })
    expect(res.statusCode).toBe(404)
    expect(res.json()).toMatchObject({ code: 404 })
  })

  it('GET /health stays 200 unauthenticated (nasUrl feeds the login page display, D17)', async () => {
    const { app } = appWith([])
    const res = await app.inject({ method: 'GET', url: '/health' })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ ok: true, nasUrl: 'https://nas.test:5001' })
  })
})
