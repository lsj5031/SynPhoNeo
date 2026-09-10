import { describe, expect, it } from 'vitest'
import { loadConfig } from '../../src/config.js'
import { buildApp } from '../../src/server.js'

function testApp() {
  return buildApp(loadConfig({ NAS_URL: 'https://localhost:5001', LOG_LEVEL: 'silent' }))
}

describe('app factory', () => {
  it('GET /health returns 200 { ok: true, nasUrl } without auth (D17: login page NAS address display)', async () => {
    const res = await testApp().inject({ method: 'GET', url: '/health' })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ ok: true, nasUrl: 'https://localhost:5001' })
  })

  it('unknown routes return 404', async () => {
    const res = await testApp().inject({ method: 'GET', url: '/nope' })
    expect(res.statusCode).toBe(404)
  })

  it('VAL-GW-001: invented /api/* routes return 404 (never routed to the NAS)', async () => {
    const app = testApp()
    for (const [method, url] of [
      ['GET', '/api/unknown'],
      ['GET', '/api/unknown/sub'],
      ['POST', '/api/admin'],
      ['POST', '/api/delete'],
      ['DELETE', '/api/items'],
    ] as const) {
      const res = await app.inject({ method, url })
      expect(res.statusCode, `${method} ${url}`).toBe(404)
    }
  })

  it('VAL-GW-001: method mismatch on a known route is rejected (recorded: 405)', async () => {
    const res = await testApp().inject({ method: 'GET', url: '/api/items' })
    expect([404, 405]).toContain(res.statusCode)
  })
})

describe('error handler — Fastify-level body errors (misc-gateway-nits #1)', () => {
  it('malformed JSON body → 400 with the body-parse copy, never 500', async () => {
    const res = await testApp().inject({
      method: 'POST',
      url: '/api/items',
      headers: { 'content-type': 'application/json' },
      payload: '{ not json',
    })
    expect(res.statusCode).toBe(400)
    expect(res.json()).toEqual({ code: 400, message: '请求体格式不正确' })
  })

  it('oversized JSON body → 413 with the too-large copy, never 500', async () => {
    // Fastify default bodyLimit is 1 MB — push past it.
    const res = await testApp().inject({
      method: 'POST',
      url: '/api/items',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ pad: 'x'.repeat(2 * 1024 * 1024) }),
    })
    expect(res.statusCode).toBe(413)
    expect(res.json()).toEqual({ code: 413, message: '请求体过大，请检查后重试' })
  })
})
