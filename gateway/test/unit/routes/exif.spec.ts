import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { loadConfig } from '../../../src/config.js'
import { DsmClient } from '../../../src/dsm/client.js'
import { buildApp } from '../../../src/server.js'
import { SESSION_COOKIE } from '../../../src/sessions.js'
import { createTransportDouble, silentLogger, type TransportDouble } from '../helpers/fakeDsm.js'

const exifFixture = JSON.parse(
  readFileSync('test/fixtures/item-get-exif.json', 'utf8'),
) as unknown

function callsOf(double: TransportDouble): Array<{ api: string; method: string; body: Record<string, string> }> {
  return double.calls.map((req) => {
    const body = double.bodyOf(req)
    return { api: body.api ?? '', method: body.method ?? '', body }
  })
}

function appWith(steps: Parameters<TransportDouble['enqueue']> = []) {
  const double = createTransportDouble()
  double.enqueue(...steps)
  const config = loadConfig({ NAS_URL: 'https://nas.test:5001' })
  const dsm = new DsmClient({ config, logger: silentLogger, transport: double.transport })
  const app = buildApp(config, { dsm })
  const cookie = app.sessions.createSession({ sid: 'SID-EXIF' })
  const inject = (url: string) =>
    app.inject({ method: 'GET', url, headers: { cookie: `${SESSION_COOKIE}=${cookie}` } })
  return { app, double, inject }
}

describe('GET /api/exif/:id (VAL-GW-022 unit leg, API_MAP §4.1/§4.9)', () => {
  it('maps the recorded fixture into the EXIF map; ARRAY id spelling on the wire', async () => {
    const { inject, double } = appWith([{ kind: 'json', envelope: { success: true, data: exifFixture } }])
    const res = await inject('/api/exif/260945')
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({
      Model: 'X-T5',
      Manufacturer: 'FUJIFILM',
      'Lens Model': 'XF 23mm',
      'Date and Time (original)': '2026:08:28 23:37:34',
    })
    const call = callsOf(double)[0]
    expect(call?.api).toBe('SYNO.Foto.Browse.Item')
    expect(call?.method).toBe('get_exif')
    // Scalar spelling returns {list:[]} — the array form is mandatory:
    expect(JSON.parse(call?.body.id ?? '')).toEqual([260945])
  })

  it('bad/absent id → NAS success+empty maps to 404 envelope (API_MAP §4.9)', async () => {
    const { inject } = appWith([{ kind: 'json', envelope: { success: true, data: { list: [] } } }])
    const res = await inject('/api/exif/999999999')
    expect(res.statusCode).toBe(404)
    expect(res.json()).toMatchObject({ code: 404 })
    expect(res.body).not.toContain('stack')
  })

  it.each(['abc', '-1', '1.5'])('malformed id %s → 400 with ZERO NAS calls (VAL-GW-029)', async (id) => {
    const { inject, double } = appWith()
    const res = await inject(`/api/exif/${id}`)
    expect(res.statusCode, id).toBe(400)
    expect(double.calls.length).toBe(0)
  })

  it('no session → 401 before anything else', async () => {
    const { app, double } = appWith()
    const res = await app.inject({ method: 'GET', url: '/api/exif/1' })
    expect(res.statusCode).toBe(401)
    expect(double.calls.length).toBe(0)
  })
})
