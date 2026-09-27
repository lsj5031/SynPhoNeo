import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  DID_COOKIE,
  SESSION_COOKIE,
  SessionStore,
  parseCookies,
  serializeCookie,
} from '../../src/sessions.js'

describe('SessionStore', () => {
  it('restores encrypted sessions across restarts and persists logout and expiry', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spn-session-'))
    const file = join(dir, 'sessions.enc')
    try {
      const first = new SessionStore('stable-secret', { file })
      const cookie = first.createSession({ sid: 'NAS-PRIVATE-SID', did: 'DEVICE' })
      expect(readFileSync(file).includes(Buffer.from('NAS-PRIVATE-SID'))).toBe(false)
      const second = new SessionStore('stable-secret', { file })
      expect(second.resolveSession(cookie)).toEqual(first.resolveSession(cookie))
      expect(() => new SessionStore('wrong-secret', { file })).toThrow()
      vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 25 * 60 * 60 * 1000)
      expect(new SessionStore('stable-secret', { file }).resolveSession(cookie)).toBeNull()
      vi.restoreAllMocks()
      second.destroySession(cookie)
      expect(new SessionStore('stable-secret', { file }).resolveSession(cookie)).toBeNull()
    } finally { vi.restoreAllMocks(); rmSync(dir, { recursive: true, force: true }) }
  })

  it('creates and resolves a signed session cookie', () => {
    const store = new SessionStore('test-secret-placeholder')
    const cookie = store.createSession({ sid: 'SIDVAL', did: 'DIDVAL' })
    const resolved = store.resolveSession(cookie)
    expect(resolved).toMatchObject({ sid: 'SIDVAL', did: 'DIDVAL' })
    // Opaque per-session cache namespace (audit issue 2) — never the NAS sid.
    expect(typeof resolved?.cacheNs).toBe('string')
    expect(resolved?.cacheNs).not.toBe('')
    expect(resolved?.cacheNs).not.toBe('SIDVAL')
  })

  it('gives every session its own cache namespace (audit issue 2)', () => {
    const store = new SessionStore('s')
    const a = store.resolveSession(store.createSession({ sid: 'S1' }))?.cacheNs
    const b = store.resolveSession(store.createSession({ sid: 'S1' }))?.cacheNs
    expect(a).toBeDefined()
    expect(b).toBeDefined()
    expect(a).not.toBe(b)
  })

  it('rejects tampered payloads, garbage, and foreign secrets', () => {
    const store = new SessionStore('secret-a')
    const cookie = store.createSession({ sid: 'S1' })
    expect(store.resolveSession(`${cookie}x`)).toBeNull()
    expect(store.resolveSession(`garbage${cookie}`)).toBeNull()
    expect(store.resolveSession('AAAA.BBBB')).toBeNull()
    expect(store.resolveSession(undefined)).toBeNull()
    const other = new SessionStore('secret-b')
    expect(other.resolveSession(cookie)).toBeNull()
  })

  it('destroys sessions and is safe on unknown cookies', () => {
    const store = new SessionStore('s')
    const cookie = store.createSession({ sid: 'S1' })
    expect(store.destroySession(cookie)).toBe(true)
    expect(store.resolveSession(cookie)).toBeNull()
    expect(store.destroySession(cookie)).toBe(false)
    expect(store.destroySession(undefined)).toBe(false)
  })

  it('supports many independent concurrent sessions (VAL-AUTH-016)', () => {
    const store = new SessionStore('s')
    const cookie1 = store.createSession({ sid: 'S1' })
    const cookie2 = store.createSession({ sid: 'S2' })
    expect(cookie1).not.toBe(cookie2)
    expect(store.resolveSession(cookie1)?.sid).toBe('S1')
    expect(store.resolveSession(cookie2)?.sid).toBe('S2')
    store.destroySession(cookie1)
    expect(store.resolveSession(cookie1)).toBeNull()
    expect(store.resolveSession(cookie2)?.sid).toBe('S2')
  })

  it('signs and verifies the remember-device cookie (VAL-AUTH-010 mechanics)', () => {
    const store = new SessionStore('s')
    const cookie = store.signRememberCookie('DIDVAL')
    expect(store.verifyRememberCookie(cookie)).toBe('DIDVAL')
    expect(store.verifyRememberCookie(`${cookie}tamper`)).toBeNull()
    expect(store.verifyRememberCookie(undefined)).toBeNull()
  })

  it('evicts the least-recently-used session when the size cap is hit (misc-gateway-nits #2)', () => {
    const store = new SessionStore('s', { maxSize: 2 })
    const a = store.createSession({ sid: 'A' })
    const b = store.createSession({ sid: 'B' })
    // Touch A so B becomes the LRU.
    expect(store.resolveSession(a)?.sid).toBe('A')
    const c = store.createSession({ sid: 'C' }) // cap 2 → evict LRU (B)
    expect(store.resolveSession(c)?.sid).toBe('C')
    expect(store.resolveSession(a)?.sid).toBe('A')
    expect(store.resolveSession(b)).toBeNull()
  })

  it('sweeps sessions idle past the TTL and slides the deadline on activity (misc-gateway-nits #2)', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    try {
      const store = new SessionStore('s', { maxAgeMs: 100 })
      const cookie = store.createSession({ sid: 'S1' })
      vi.advanceTimersByTime(60)
      expect(store.resolveSession(cookie)?.sid).toBe('S1')
      vi.advanceTimersByTime(60)
      // Beyond the original TTL; the first touch kept this session alive.
      expect(store.resolveSession(cookie)?.sid).toBe('S1')
      vi.advanceTimersByTime(80)
      expect(store.resolveSession(cookie)?.sid).toBe('S1')
      vi.advanceTimersByTime(120)
      // Idle beyond the sliding deadline: expire without another touch.
      expect(store.resolveSession(cookie)).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('cookie helpers', () => {
  it('serializes HttpOnly session cookies (VAL-GW-026)', () => {
    const header = serializeCookie(SESSION_COOKIE, 'v.sig')
    expect(header).toContain(`${SESSION_COOKIE}=v.sig`)
    expect(header).toContain('HttpOnly')
    expect(header).toContain('Path=/')
    expect(header).toContain('SameSite=Lax')
  })

  it('serializes the did cookie with the 30-day max-age (VAL-AUTH-010)', () => {
    const header = serializeCookie(DID_COOKIE, 'v.sig', { maxAge: 30 * 24 * 60 * 60 })
    expect(header).toContain('Max-Age=2592000')
    expect(header).toContain('HttpOnly')
  })

  it('serializes expiry for logout', () => {
    const header = serializeCookie(SESSION_COOKIE, '', { expire: true })
    expect(header).toContain('Max-Age=0')
  })

  it('parses cookie headers', () => {
    expect(parseCookies('spn_session=a.b; spn_did=c.d')).toEqual({ spn_session: 'a.b', spn_did: 'c.d' })
    expect(parseCookies(undefined)).toEqual({})
  })
})
