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
