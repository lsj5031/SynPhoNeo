import { describe, expect, it } from 'vitest'
import {
  AUTH_COPY,
  AuthError,
  NasBadResponseError,
  NasTimeoutError,
  NasUnreachableError,
  QueueOverflowError,
  SessionExpiredError,
  WhitelistError,
  authErrorFor,
  nasUnreachableCopy,
} from '../../src/errors.js'

describe('PRD §5.1 auth error copy table (VAL-AUTH-008)', () => {
  it('maps every known Auth code to the exact PRD copy', () => {
    expect(AUTH_COPY[400]).toBe('账号或密码不对')
    expect(AUTH_COPY[401]).toBe('这个账号被停用了')
    expect(AUTH_COPY[402]).toBe('这个账号没有 Photos 权限')
    expect(AUTH_COPY[403]).toBe('需要两步验证码')
    expect(AUTH_COPY[404]).toBe('验证码不对')
    expect(AUTH_COPY[406]).toBe('这个账号强制两步验证，请填验证码')
    expect(AUTH_COPY[407]).toBe('这个 IP 被 NAS 封了，去 DSM 控制面板解封')
  })

  it('authErrorFor keeps the NAS code as the HTTP status with byte-exact copy', () => {
    // 401/402/406/407 are not E2E-triggerable on the healthy test account —
    // the unit mapping IS the contract evidence (VAL-AUTH-008).
    for (const code of [401, 402, 406, 407]) {
      const err = authErrorFor(code)
      expect(err).toBeInstanceOf(AuthError)
      expect(err.status).toBe(code)
      expect(err.nasCode).toBe(code)
      expect(err.message).toBe(AUTH_COPY[code])
    }
    expect(authErrorFor(400).message).toBe('账号或密码不对')
    expect(authErrorFor(403).message).toBe('需要两步验证码')
    expect(authErrorFor(404).message).toBe('验证码不对')
  })

  it('never produces 未知错误 for unknown codes (PRD §5.1 MUST)', () => {
    const err = authErrorFor(499)
    expect(err.message).not.toContain('未知错误')
    expect(err.message.length).toBeGreaterThan(0)
  })
})

describe('transport-level error mapping (VAL-GW-014/023/024)', () => {
  it('unreachable carries the exact PRD copy with the configured address substituted', () => {
    const err = new NasUnreachableError('http://192.0.2.1:5001')
    expect(err.status).toBe(502)
    expect(err.message).toBe('连不上 NAS（http://192.0.2.1:5001），检查网关配置')
    expect(nasUnreachableCopy('http://192.0.2.1:5001')).toBe('连不上 NAS（http://192.0.2.1:5001），检查网关配置')
  })

  it('timeout maps to 504 with clean actionable copy — never raw error text', () => {
    const err = new NasTimeoutError()
    expect(err.status).toBe(504)
    expect(err.message).not.toContain('未知错误')
    expect(err.message).not.toMatch(/AbortError|ETIMEDOUT|ECONNREFUSED/)
  })

  it('queue overflow maps to 503 (PRD §6.6)', () => {
    expect(new QueueOverflowError().status).toBe(503)
  })

  it('NAS error 119 maps to 401 with nasCode 119 (VAL-GW-023)', () => {
    const err = new SessionExpiredError()
    expect(err.status).toBe(401)
    expect(err.nasCode).toBe(119)
  })

  it('whitelist violations are 403 at the client boundary (VAL-GW-007)', () => {
    const err = new WhitelistError('SYNO.Foto.Browse.Item', 'set')
    expect(err.status).toBe(403)
    // internal context must not leak into the client-facing copy
    expect(err.message).not.toContain('SYNO')
  })

  it('unparseable NAS responses map to 502, never a raw passthrough', () => {
    expect(new NasBadResponseError().status).toBe(502)
  })
})
