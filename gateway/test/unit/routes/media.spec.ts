import { describe, expect, it } from 'vitest'
import { assetSideKey } from '../../../src/assetSideCache.js'
import { loadConfig } from '../../../src/config.js'
import { DsmClient } from '../../../src/dsm/client.js'
import type { AssetSideEntry } from '../../../src/mapping/asset.js'
import { buildApp } from '../../../src/server.js'
import { SESSION_COOKIE } from '../../../src/sessions.js'
import { createTransportDouble, silentLogger, type TransportDouble } from '../helpers/fakeDsm.js'

/**
 * Media-proxy unit matrix (transport doubles at the dsm/calls boundary —
 * architecture §7, D15): readiness + cacheKey validation resolve from the
 * page-DTO side cache BEFORE any NAS byte (PRD §6.6, D27); binary NAS
 * responses are never trusted by status alone (D20/D24).
 */

const ITEM_ID = 260945
const UNIT_ID = 260729
const CACHE_KEY = '260729_1756399054'
/** side entry as a page response would have cached it (xl NOT ready). */
const SIDE: AssetSideEntry = {
  space: 'personal',
  unitId: UNIT_ID,
  cacheKey: CACHE_KEY,
  thumb: { sm: true, m: true, xl: false },
}
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])
const CACHE_NS = 'NS-MEDIA'
/** Thumb bytes are private to one account (audit issue 2). */
const IMMUTABLE = 'private, max-age=31536000, immutable'

function appWith(steps: Parameters<TransportDouble['enqueue']> = [], side: AssetSideEntry | null = SIDE) {
  const double = createTransportDouble()
  double.enqueue(...steps)
  const config = loadConfig({ NAS_URL: 'https://nas.test:5001' })
  const dsm = new DsmClient({ config, logger: silentLogger, transport: double.transport })
  const app = buildApp(config, { dsm })
  const cookie = app.sessions.createSession({ sid: 'SID-MEDIA', cacheNs: CACHE_NS })
  if (side !== null) app.recentAssets.remember(assetSideKey(CACHE_NS, side.space, ITEM_ID), side)
  const inject = (url: string) =>
    app.inject({ method: 'GET', url, headers: { cookie: `${SESSION_COOKIE}=${cookie}` } })
  return { app, double, inject }
}

function thumbUrl(id: number | string, cacheKey: string, size: string, ns = CACHE_NS): string {
  return `/api/thumb/${id}/${cacheKey}/${size}?ns=${ns}`
}

describe('GET /api/thumb/:id/:cacheKey/:size', () => {
  it('serves a ready size as image bytes with the EXACT immutable header (VAL-GW-018/017)', async () => {
    const { inject, double } = appWith([
      { kind: 'bytes', status: 200, bytes: JPEG, contentType: 'image/jpeg' },
    ])
    const res = await inject(thumbUrl(ITEM_ID, CACHE_KEY, 'sm'))
    expect(res.statusCode).toBe(200)
    expect(res.headers['cache-control']).toBe(IMMUTABLE)
    expect(res.headers['content-type']).toBe('image/jpeg')
    expect(Buffer.compare(res.rawPayload, JPEG)).toBe(0)

    // Wire shape (PRD §8.2 + API_MAP §4.5): GET entry.cgi, item id in the
    // id param, cache_key from the DTO, type=unit, size, _sid in the URL only.
    expect(double.calls.length).toBe(1)
    const call = double.calls[0]
    expect(call.method).toBe('GET')
    const query = double.queryOf(call)
    expect(query.api).toBe('SYNO.Foto.Thumbnail')
    expect(query.method).toBe('get')
    expect(query.id).toBe(String(ITEM_ID))
    expect(query.cache_key).toBe(CACHE_KEY)
    expect(query.type).toBe('unit')
    expect(query.size).toBe('sm')
    expect(query._sid).toBe('SID-MEDIA')
  })

  it('checks readiness from the cached DTO BEFORE the NAS — not-ready size → 404 with ZERO transport calls (VAL-GW-019)', async () => {
    const { inject, double } = appWith()
    const res = await inject(thumbUrl(ITEM_ID, CACHE_KEY, 'xl'))
    expect(res.statusCode).toBe(404)
    expect(double.calls.length).toBe(0)
    expect(res.json()).toMatchObject({ code: 404 })
    expect(res.body).not.toContain('stack')
  })

  it('rejects a stale/foreign cacheKey without a NAS call — gateway-side stale protection (VAL-GW-020, D27)', async () => {
    const { inject, double } = appWith()
    const res = await inject(thumbUrl(ITEM_ID, `${UNIT_ID}_999999999`, 'sm'))
    expect(res.statusCode).toBe(404)
    expect(double.calls.length).toBe(0)
  })

  it.each(['huge', '200', 'XL', 'medium'])('rejects size %s with 4xx before any NAS request (VAL-GW-020)', async (size) => {
    const { inject, double } = appWith()
    const res = await inject(thumbUrl(ITEM_ID, CACHE_KEY, size))
    expect([400, 404]).toContain(res.statusCode)
    expect(res.statusCode).toBe(400)
    expect(double.calls.length).toBe(0)
  })

  it('404s ids never seen in a page response (side-cache miss) without a NAS call', async () => {
    const { inject, double } = appWith()
    const res = await inject(thumbUrl(999999999, '999999999_0', 'sm'))
    expect(res.statusCode).toBe(404)
    expect(double.calls.length).toBe(0)
  })

  it.each(['abc', '-1', '1.5'])('malformed id %s → 400 with ZERO NAS calls (VAL-GW-029)', async (id) => {
    const { inject, double } = appWith()
    const res = await inject(thumbUrl(id, 'whatever_1', 'sm'))
    expect(res.statusCode, id).toBe(400)
    expect(double.calls.length).toBe(0)
  })

  it('maps NAS 404 text/html (bad id / sub-240px original) to the clean 404 envelope (D20, D27)', async () => {
    const { inject } = appWith([
      { kind: 'raw', status: 404, body: '<html>not found</html>', contentType: 'text/html' },
    ])
    const res = await inject(thumbUrl(ITEM_ID, CACHE_KEY, 'm'))
    expect(res.statusCode).toBe(404)
    expect(res.headers['content-type']).toContain('application/json')
    expect(res.json()).toMatchObject({ code: 404 })
    expect(res.body).not.toContain('html')
    expect(res.body).not.toContain('stack')
  })

  it('sniffs a NAS JSON error envelope riding on HTTP 200 instead of trusting the status (D24)', async () => {
    const { inject } = appWith([
      {
        kind: 'bytes',
        status: 200,
        bytes: Buffer.from(JSON.stringify({ error: { code: 117 }, success: false })),
        contentType: 'application/json',
      },
    ])
    const res = await inject(thumbUrl(ITEM_ID, CACHE_KEY, 'sm'))
    expect(res.statusCode).toBe(404)
    expect(res.json()).toMatchObject({ code: 404 })
  })

  it('maps a NAS 119 envelope on the media path to HTTP 401', async () => {
    const { inject } = appWith([
      {
        kind: 'bytes',
        status: 200,
        bytes: Buffer.from(JSON.stringify({ error: { code: 119 }, success: false })),
        contentType: 'application/json',
      },
    ])
    const res = await inject(thumbUrl(ITEM_ID, CACHE_KEY, 'sm'))
    expect(res.statusCode).toBe(401)
  })

  it('no session → 401 before anything else', async () => {
    const { app, double } = appWith()
    const res = await app.inject({ method: 'GET', url: thumbUrl(ITEM_ID, CACHE_KEY, 'sm') })
    expect(res.statusCode).toBe(401)
    expect(double.calls.length).toBe(0)
  })

  it('D33: a repeated thumb serves from the LRU — same bytes, ZERO further transport calls; failures are not cached', async () => {
    const { inject, double } = appWith([
      { kind: 'bytes', status: 200, bytes: JPEG, contentType: 'image/jpeg' },
    ])
    const first = await inject(thumbUrl(ITEM_ID, CACHE_KEY, 'sm'))
    expect(first.statusCode).toBe(200)
    const second = await inject(thumbUrl(ITEM_ID, CACHE_KEY, 'sm'))
    expect(second.statusCode).toBe(200)
    expect(Buffer.compare(second.rawPayload, first.rawPayload)).toBe(0)
    expect(double.calls.length).toBe(1) // the second answer never left the gateway

    // A DIFFERENT cacheKey for the same item is a different (regenerated)
    // thumb — it must NOT hit the old entry: it 404s on the missing queued
    // response rather than serving stale bytes.
    const stale = await inject(thumbUrl(ITEM_ID, `${CACHE_KEY}x`, 'sm'))
    expect(stale.statusCode).toBe(404)
    expect(double.calls.length).toBe(1)
  })
})

describe('session cache isolation (audit issue 2)', () => {
  const JPEG_A = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x01])
  const JPEG_B = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x02])

  function twoSessions() {
    const double = createTransportDouble()
    double.enqueue(
      { kind: 'bytes', status: 200, bytes: JPEG_A, contentType: 'image/jpeg' },
      { kind: 'bytes', status: 200, bytes: JPEG_B, contentType: 'image/jpeg' },
    )
    const config = loadConfig({ NAS_URL: 'https://nas.test:5001' })
    const dsm = new DsmClient({ config, logger: silentLogger, transport: double.transport })
    const app = buildApp(config, { dsm })
    const cookieA = app.sessions.createSession({ sid: 'SID-A', cacheNs: 'NS-A' })
    const cookieB = app.sessions.createSession({ sid: 'SID-B', cacheNs: 'NS-B' })
    app.recentAssets.remember(assetSideKey('NS-A', 'personal', ITEM_ID), SIDE)
    app.recentAssets.remember(assetSideKey('NS-B', 'personal', ITEM_ID), SIDE)
    const get = (cookie: string, ns: string) =>
      app.inject({
        method: 'GET',
        url: `/api/thumb/${ITEM_ID}/${CACHE_KEY}/sm?ns=${ns}`,
        headers: { cookie: `${SESSION_COOKIE}=${cookie}` },
      })
    return { app, double, get, cookieA, cookieB }
  }

  it('serves each session its OWN bytes for the same item URL; A cached is never B hit', async () => {
    const { double, get, cookieA, cookieB } = twoSessions()
    const a1 = await get(cookieA, 'NS-A')
    const a2 = await get(cookieA, 'NS-A')
    const b1 = await get(cookieB, 'NS-B')
    expect(a1.statusCode).toBe(200)
    expect(Buffer.compare(a1.rawPayload, JPEG_A)).toBe(0)
    expect(Buffer.compare(a2.rawPayload, JPEG_A)).toBe(0)
    expect(b1.statusCode).toBe(200)
    expect(Buffer.compare(b1.rawPayload, JPEG_B)).toBe(0)
    expect(Buffer.compare(b1.rawPayload, JPEG_A)).not.toBe(0)
    expect(double.calls.length).toBe(2) // A cold + B cold; A repeat added none
  })

  it('404s a URL stamped with another session namespace instead of serving this session bytes', async () => {
    const { get, cookieB } = twoSessions()
    const res = await get(cookieB, 'NS-A')
    expect(res.statusCode).toBe(404)
    expect(Buffer.compare(res.rawPayload, JPEG_A)).not.toBe(0)
  })

  it('a session with no side entry never falls back to another session asset metadata', async () => {
    const { app, double, cookieA } = twoSessions()
    const cookieC = app.sessions.createSession({ sid: 'SID-C', cacheNs: 'NS-C' })
    const res = await app.inject({
      method: 'GET',
      url: `/api/thumb/${ITEM_ID}/${CACHE_KEY}/sm?ns=NS-C`,
      headers: { cookie: `${SESSION_COOKIE}=${cookieC}` },
    })
    expect(res.statusCode).toBe(404)
    expect(double.calls.length).toBe(0)
    // cookieA only documents that the warmed session is untouched by C.
    expect(cookieA).toBeTruthy()
  })
})

describe('space-scoped media routing (audit issue 3)', () => {
  const SHARED_UNIT = 500001
  const SHARED_KEY = '500001_1787960'
  /** The SAME numeric id as SIDE, but the shared space's photo. */
  const SHARED_SIDE: AssetSideEntry = {
    space: 'shared',
    unitId: SHARED_UNIT,
    cacheKey: SHARED_KEY,
    thumb: { sm: true, m: true, xl: true },
  }

  function spaceApp(steps: Parameters<TransportDouble['enqueue']> = []) {
    const double = createTransportDouble()
    double.enqueue(...steps)
    const config = loadConfig({ NAS_URL: 'https://nas.test:5001' })
    const dsm = new DsmClient({ config, logger: silentLogger, transport: double.transport })
    const app = buildApp(config, { dsm })
    const cookie = app.sessions.createSession({ sid: 'SID-SPACE', cacheNs: CACHE_NS })
    app.recentAssets.remember(assetSideKey(CACHE_NS, 'personal', ITEM_ID), SIDE)
    app.recentAssets.remember(assetSideKey(CACHE_NS, 'shared', ITEM_ID), SHARED_SIDE)
    const get = (url: string) =>
      app.inject({ method: 'GET', url, headers: { cookie: `${SESSION_COOKIE}=${cookie}` } })
    return { app, double, get }
  }

  it('a shared thumb resolves through SYNO.FotoTeam.Thumbnail, its own cacheKey, not the personal entry', async () => {
    const { get, double } = spaceApp([
      { kind: 'bytes', status: 200, bytes: JPEG, contentType: 'image/jpeg' },
      { kind: 'bytes', status: 200, bytes: JPEG, contentType: 'image/jpeg' },
    ])
    const shared = await get(`/api/thumb/${ITEM_ID}/${SHARED_KEY}/sm?space=shared&ns=${CACHE_NS}`)
    expect(shared.statusCode).toBe(200)
    const sharedQuery = double.queryOf(double.calls[0]!)
    expect(sharedQuery.api).toBe('SYNO.FotoTeam.Thumbnail')
    expect(sharedQuery.cache_key).toBe(SHARED_KEY)

    const personal = await get(`/api/thumb/${ITEM_ID}/${CACHE_KEY}/sm?space=personal&ns=${CACHE_NS}`)
    expect(personal.statusCode).toBe(200)
    const personalQuery = double.queryOf(double.calls[1]!)
    expect(personalQuery.api).toBe('SYNO.Foto.Thumbnail')
    expect(personalQuery.cache_key).toBe(CACHE_KEY)
  })

  it('a personal side entry never answers a shared request for the same numeric id (zero NAS calls)', async () => {
    const double = createTransportDouble()
    const config = loadConfig({ NAS_URL: 'https://nas.test:5001' })
    const dsm = new DsmClient({ config, logger: silentLogger, transport: double.transport })
    const app = buildApp(config, { dsm })
    const cookie = app.sessions.createSession({ sid: 'SID-ONLY-PERSONAL', cacheNs: CACHE_NS })
    app.recentAssets.remember(assetSideKey(CACHE_NS, 'personal', ITEM_ID), SIDE)
    const res = await app.inject({
      method: 'GET',
      url: `/api/thumb/${ITEM_ID}/${CACHE_KEY}/sm?space=shared&ns=${CACHE_NS}`,
      headers: { cookie: `${SESSION_COOKIE}=${cookie}` },
    })
    expect(res.statusCode).toBe(404)
    expect(double.calls.length).toBe(0)
  })

  it('a stored entry whose space disagrees with the request is rejected (defense in depth)', async () => {
    const double = createTransportDouble()
    const config = loadConfig({ NAS_URL: 'https://nas.test:5001' })
    const dsm = new DsmClient({ config, logger: silentLogger, transport: double.transport })
    const app = buildApp(config, { dsm })
    const cookie = app.sessions.createSession({ sid: 'SID-MISMATCH', cacheNs: CACHE_NS })
    // Mismatched on purpose: a PERSONAL entry filed under the SHARED key.
    app.recentAssets.remember(assetSideKey(CACHE_NS, 'shared', ITEM_ID), SIDE)
    const res = await app.inject({
      method: 'GET',
      url: `/api/thumb/${ITEM_ID}/${CACHE_KEY}/sm?space=shared&ns=${CACHE_NS}`,
      headers: { cookie: `${SESSION_COOKIE}=${cookie}` },
    })
    expect(res.statusCode).toBe(404)
    expect(double.calls.length).toBe(0)
  })

  it('shared original + video resolve through FotoTeam with the shared unit id', async () => {
    const MP4 = Buffer.concat([
      Buffer.from([0x00, 0x00, 0x00, 0x18]),
      Buffer.from('ftypisom', 'latin1'),
      Buffer.alloc(16),
    ])
    const { get, double } = spaceApp([
      { kind: 'bytes', status: 200, bytes: JPEG, contentType: 'image/jpeg' },
      { kind: 'bytes', status: 200, bytes: MP4, contentType: 'video/mp4' },
    ])
    const original = await get(`/api/original/${ITEM_ID}?space=shared`)
    expect(original.statusCode).toBe(200)
    const dl = double.queryOf(double.calls[0]!)
    expect(dl.api).toBe('SYNO.FotoTeam.Download')
    expect(dl.unit_id).toBe(`[${SHARED_UNIT}]`)

    const video = await get(`/api/video/${ITEM_ID}?space=shared`)
    expect(video.statusCode).toBe(200)
    const stream = double.queryOf(double.calls[1]!)
    expect(stream.api).toBe('SYNO.FotoTeam.Streaming')
    expect(stream.id).toBe(String(SHARED_UNIT))
  })
})

describe('GET /api/original/:id', () => {
  it('downloads the ORIGINAL via unit_id (NOT the item id) and forwards NAS bytes + headers (VAL-GW-021, D24)', async () => {
    const disposition = 'inline; filename="IMG_20260718_121430.jpg"'
    const { inject, double } = appWith([
      { kind: 'bytes', status: 200, bytes: JPEG, contentType: 'image/jpeg', disposition },
    ])
    const res = await inject(`/api/original/${ITEM_ID}`)
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toBe('image/jpeg')
    expect(res.headers['content-disposition']).toBe(disposition)
    expect(Buffer.compare(res.rawPayload, JPEG)).toBe(0)

    expect(double.calls.length).toBe(1)
    const call = double.calls[0]
    expect(call.method).toBe('GET')
    const query = double.queryOf(call)
    expect(query.api).toBe('SYNO.Foto.Download')
    expect(query.method).toBe('download')
    expect(query.unit_id).toBe(`[${UNIT_ID}]`)
    expect(query.id).toBeUndefined()
  })

  it('serves video originals with their media content type (VAL-GW-021)', async () => {
    const mp4 = Buffer.concat([Buffer.from([0x00, 0x00, 0x00, 0x18]), Buffer.from('ftypisom', 'latin1'), Buffer.alloc(16)])
    const { inject } = appWith([
      { kind: 'bytes', status: 200, bytes: mp4, contentType: 'video/mp4', disposition: 'inline; filename="VID_20260720_204209.mp4"' },
    ])
    const res = await inject(`/api/original/${ITEM_ID}`)
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toBe('video/mp4')
    expect(res.body.length).toBe(mp4.length)
  })

  it('maps the HTTP 200 + JSON error 117 envelope to a clean 404 — sniff the envelope, never the status (D24)', async () => {
    const { inject } = appWith([
      {
        kind: 'bytes',
        status: 200,
        bytes: Buffer.from(JSON.stringify({ error: { code: 117 }, success: false })),
        contentType: 'application/json',
      },
    ])
    const res = await inject(`/api/original/${ITEM_ID}`)
    expect(res.statusCode).toBe(404)
    expect(res.headers['content-type']).toContain('application/json')
    expect(res.json()).toMatchObject({ code: 404 })
    // No raw NAS passthrough — the envelope never echoes the NAS shape:
    expect(res.body).not.toContain('success')
    expect(res.body).not.toContain('stack')
  })

  it('maps a NAS 404 text/html to the clean 404 envelope (D20)', async () => {
    const { inject } = appWith([
      { kind: 'raw', status: 404, body: '<html>not found</html>', contentType: 'text/html' },
    ])
    const res = await inject(`/api/original/${ITEM_ID}`)
    expect(res.statusCode).toBe(404)
    expect(res.json()).toMatchObject({ code: 404 })
  })

  it('side-cache miss → 404 without any NAS call', async () => {
    const { inject, double } = appWith()
    const res = await inject('/api/original/999999999')
    expect(res.statusCode).toBe(404)
    expect(double.calls.length).toBe(0)
  })

  it.each(['abc', '-1', '1.5'])('malformed id %s → 400 with ZERO NAS calls (VAL-GW-029)', async (id) => {
    const { inject, double } = appWith()
    const res = await inject(`/api/original/${id}`)
    expect(res.statusCode, id).toBe(400)
    expect(double.calls.length).toBe(0)
  })

  it('no session → 401 before anything else', async () => {
    const { app, double } = appWith()
    const res = await app.inject({ method: 'GET', url: `/api/original/${ITEM_ID}` })
    expect(res.statusCode).toBe(401)
    expect(double.calls.length).toBe(0)
  })
})

describe('GET /api/video/:id', () => {
  const MP4 = Buffer.concat([Buffer.from([0x00, 0x00, 0x00, 0x18]), Buffer.from('ftypisom', 'latin1'), Buffer.alloc(16)])

  it('streams via Streaming FIRST (unit id in the STREAMING id space, D24), forwarding media bytes', async () => {
    const { inject, double } = appWith([
      { kind: 'bytes', status: 200, bytes: MP4, contentType: 'video/mp4' },
    ])
    const res = await inject(`/api/video/${ITEM_ID}`)
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toBe('video/mp4')
    expect(Buffer.compare(res.rawPayload, MP4)).toBe(0)
    // Exactly one NAS call — the Streaming one.
    expect(double.calls.length).toBe(1)
    const query = double.queryOf(double.calls[0]!)
    expect(query.api).toBe('SYNO.Foto.Streaming')
    expect(query.method).toBe('streaming')
    expect(query.id).toBe(String(UNIT_ID))
    expect(query.quality).toBe('original')
  })

  it('Streaming 404 (untranscoded, API_MAP §4.5) falls back to the ORIGINAL MP4 via Download unit_id — one fallback call', async () => {
    const { inject, double } = appWith([
      { kind: 'raw', status: 404, body: '<html>no rendition</html>', contentType: 'text/html' },
      { kind: 'bytes', status: 200, bytes: MP4, contentType: 'video/mp4' },
    ])
    const res = await inject(`/api/video/${ITEM_ID}`)
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toBe('video/mp4')
    expect(double.calls.length).toBe(2)
    expect(double.queryOf(double.calls[0]!).api).toBe('SYNO.Foto.Streaming')
    const dl = double.queryOf(double.calls[1]!)
    expect(dl.api).toBe('SYNO.Foto.Download')
    expect(dl.unit_id).toBe(`[${UNIT_ID}]`)
  })

  it('a Streaming JSON error envelope on HTTP 200 also falls back (D24 sniffing, never status alone)', async () => {
    const { inject, double } = appWith([
      {
        kind: 'bytes',
        status: 200,
        bytes: Buffer.from(JSON.stringify({ error: { code: 120 }, success: false })),
        contentType: 'application/json',
      },
      { kind: 'bytes', status: 200, bytes: MP4, contentType: 'video/mp4' },
    ])
    const res = await inject(`/api/video/${ITEM_ID}`)
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toBe('video/mp4')
    expect(double.calls.length).toBe(2)
  })

  it('both legs failing → clean 404 envelope (VAL-LB-015 degradation), no raw passthrough', async () => {
    const { inject } = appWith([
      { kind: 'raw', status: 404, body: '<html>no rendition</html>', contentType: 'text/html' },
      { kind: 'raw', status: 404, body: '<html>not found</html>', contentType: 'text/html' },
    ])
    const res = await inject(`/api/video/${ITEM_ID}`)
    expect(res.statusCode).toBe(404)
    expect(res.json()).toMatchObject({ code: 404 })
    expect(res.body).not.toContain('<html>')
    expect(res.body).not.toContain('stack')
  })

  it('Download envelope error (117) after a Streaming failure maps to the clean 404 (D24)', async () => {
    const { inject } = appWith([
      { kind: 'raw', status: 404, body: '<html>no rendition</html>', contentType: 'text/html' },
      {
        kind: 'bytes',
        status: 200,
        bytes: Buffer.from(JSON.stringify({ error: { code: 117 }, success: false })),
        contentType: 'application/json',
      },
    ])
    const res = await inject(`/api/video/${ITEM_ID}`)
    expect(res.statusCode).toBe(404)
    expect(res.json()).toMatchObject({ code: 404 })
  })

  it('side-cache miss → 404 without any NAS call; no session → 401', async () => {
    const miss = appWith()
    const res = await miss.inject(`/api/video/999999999`)
    expect(res.statusCode).toBe(404)
    expect(miss.double.calls.length).toBe(0)

    const noSession = appWith()
    const res2 = await noSession.app.inject({ method: 'GET', url: `/api/video/${ITEM_ID}` })
    expect(res2.statusCode).toBe(401)
    expect(noSession.double.calls.length).toBe(0)
  })
})
