import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { assetSideKey } from '../../../src/assetSideCache.js'
import { loadConfig } from '../../../src/config.js'
import { DsmClient } from '../../../src/dsm/client.js'
import { SemaphorePool } from '../../../src/semaphores.js'
import { buildApp } from '../../../src/server.js'
import { SESSION_COOKIE } from '../../../src/sessions.js'
import {
  createTransportDouble,
  silentLogger,
  trackConcurrency,
  type ScriptedStep,
  type TransportDouble,
} from '../helpers/fakeDsm.js'

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(`test/fixtures/${name}`, 'utf8')) as unknown

const timelineFixture = fixture('timeline-get.json')
const pageFixture = fixture('item-list-page.json') as { list: unknown[] }
const keywordFixture = fixture('search-list-item-keyword.json')
const countFixture = fixture('search-count-item.json')
const countAll = { count: 20066 }
/** Explicit session cache namespace for deterministic side-cache lookup. */
const DATA_NS = 'NS-DATA'

interface Call {
  api: string
  method: string
  body: Record<string, string>
}

function callsOf(double: TransportDouble): Call[] {
  return double.calls.map((req) => {
    const body = double.bodyOf(req)
    return { api: body.api ?? '', method: body.method ?? '', body }
  })
}

function timelineCalls(double: TransportDouble): Call[] {
  return callsOf(double).filter((c) => c.api.endsWith('Browse.Timeline'))
}

function appWith(
  options: {
    steps?: ScriptedStep[]
    defaultEnvelope?: unknown
    delayMs?: number
    maxQueue?: number
    env?: Record<string, string>
  } = {},
) {
  const double = createTransportDouble()
  if (options.defaultEnvelope !== undefined) double.setDefault(options.defaultEnvelope, options.delayMs)
  double.enqueue(...(options.steps ?? []))
  const config = loadConfig({ NAS_URL: 'https://nas.test:5001', ...options.env })
  const { wrapped, max } = trackConcurrency(double.transport)
  const dsm = new DsmClient({
    config,
    logger: silentLogger,
    transport: wrapped,
    ...(options.maxQueue !== undefined
      ? { semaphores: new SemaphorePool(2, 8, options.maxQueue) }
      : {}),
  })
  const app = buildApp(config, { dsm })
  const cookie = app.sessions.createSession({ sid: 'SID-DATA', did: 'DID-DATA', cacheNs: DATA_NS })
  type InjectResult = Awaited<ReturnType<typeof app.inject>>
  const inject = (
    method: 'POST' | 'GET',
    url: string,
    payload?: unknown,
    extraCookie?: string,
  ): Promise<InjectResult> =>
    app.inject({
      method,
      url,
      headers: { cookie: `${SESSION_COOKIE}=${extraCookie ?? cookie}` },
      ...(payload !== undefined ? { payload: payload as object } : {}),
    })
  return { app, double, inject, maxConcurrent: max }
}

describe('session guard on data endpoints (VAL-AUTH-022/026)', () => {
  it('401 envelope without a cookie; zero NAS calls', async () => {
    const { app, double } = appWith()
    const res = await app.inject({ method: 'POST', url: '/api/buckets', payload: {} })
    expect(res.statusCode).toBe(401)
    expect(res.json()).toEqual({ code: 401, message: '登录已过期，请重新登录' })
    expect(double.calls.length).toBe(0)
  })

  it('401 with a forged cookie; zero NAS calls', async () => {
    const { inject, double } = appWith()
    const res = await inject('POST', '/api/buckets', {}, 'forged.0')
    expect(res.statusCode).toBe(401)
    expect(double.calls.length).toBe(0)
  })

  it('every data endpoint demands a session', async () => {
    const { app, double } = appWith()
    const endpoints: Array<['POST' | 'GET', string]> = [
      ['POST', '/api/buckets'],
      ['POST', '/api/items'],
      ['POST', '/api/count'],
      ['GET', '/api/facets'],
      ['GET', '/api/folders'],
      ['GET', '/api/exif/1'],
    ]
    for (const [method, url] of endpoints) {
      const res = await app.inject({ method, url })
      expect(res.statusCode, url).toBe(401)
    }
    expect(double.calls.length).toBe(0)
  })
})

describe('POST /api/buckets — Timeline routing, cache, single-flight (VAL-GW-016/030)', () => {
  it('maps the populated fixture into descending buckets; no filter → Timeline get', async () => {
    const { inject, double } = appWith({ steps: [{ kind: 'json', envelope: { success: true, data: timelineFixture } }] })
    const res = await inject('POST', '/api/buckets', { space: 'personal' })
    expect(res.statusCode).toBe(200)
    const buckets = res.json() as Array<{ year: number; month: number; count: number }>
    expect(buckets[0]).toEqual({ year: 2026, month: 8, count: 213 })
    expect(timelineCalls(double)[0]?.method).toBe('get')
  })

  it('filter conditions → Timeline get_with_filter with encoded params', async () => {
    const { inject, double } = appWith()
    await inject('POST', '/api/buckets', { to: 1788220800 })
    const call = timelineCalls(double)[0]
    expect(call?.method).toBe('get_with_filter')
    expect(JSON.parse(call?.body.time ?? '')).toEqual([{ end_time: 1788307199 }]) // D23
  })

  it('two identical bodies → exactly ONE Timeline NAS call (cache hit)', async () => {
    const { inject, double } = appWith({
      defaultEnvelope: { success: true, data: timelineFixture },
      delayMs: 20,
    })
    const body = { space: 'personal' }
    const first = await inject('POST', '/api/buckets', body)
    const second = await inject('POST', '/api/buckets', body)
    expect(first.statusCode).toBe(200)
    expect(second.body).toBe(first.body)
    expect(timelineCalls(double).length).toBe(1)
  })

  it('a different Filter produces a fresh NAS call (cache keyed per Filter)', async () => {
    const { inject, double } = appWith({ defaultEnvelope: { success: true, data: timelineFixture } })
    await inject('POST', '/api/buckets', { space: 'personal' })
    await inject('POST', '/api/buckets', { space: 'personal', to: 1788220800 })
    expect(timelineCalls(double).length).toBe(2)
  })

  it('5 CONCURRENT identical requests → 1 NAS call, all identical 200s (single-flight)', async () => {
    const { inject, double } = appWith({
      defaultEnvelope: { success: true, data: timelineFixture },
      delayMs: 50,
    })
    const results = await Promise.all(
      Array.from({ length: 5 }, () => inject('POST', '/api/buckets', { space: 'personal' })),
    )
    for (const res of results) expect(res.statusCode).toBe(200)
    expect(new Set(results.map((r) => r.body)).size).toBe(1)
    expect(timelineCalls(double).length).toBe(1)
  })

  it('a cached entry expires after BUCKET_TTL → the re-pull sees library changes (VAL-TL-012)', async () => {
    const { inject, double } = appWith({
      env: { BUCKET_TTL: '1' },
      defaultEnvelope: { success: true, data: timelineFixture },
    })
    await inject('POST', '/api/buckets', { space: 'personal' })
    await inject('POST', '/api/buckets', { space: 'personal' }) // within TTL → cache hit
    expect(timelineCalls(double).length).toBe(1)
    await new Promise((resolve) => setTimeout(resolve, 1100)) // past the 1s TTL
    await inject('POST', '/api/buckets', { space: 'personal' }) // expired → fresh NAS call
    expect(timelineCalls(double).length).toBe(2)
  })
})

describe('keyword mode routing (D3, VAL-GW-010 unit leg)', () => {
  it('routes items to Search.Search list_item; no Browse.Item/Timeline calls', async () => {
    const { inject, double } = appWith({ defaultEnvelope: { success: true, data: keywordFixture } })
    const res = await inject('POST', '/api/items', { space: 'personal', q: 'synphoneo', offset: 0, limit: 50 })
    expect(res.statusCode).toBe(200)
    const calls = callsOf(double)
    expect(calls[0]?.api).toBe('SYNO.Foto.Search.Search')
    expect(calls[0]?.method).toBe('list_item')
    expect(calls[0]?.body.keyword).toBe('synphoneo')
    expect(calls.some((c) => c.api.includes('Browse'))).toBe(false)
  })

  it('keyword + other conditions = keyword alone (identical results, D3)', async () => {
    const { inject, double } = appWith({ defaultEnvelope: { success: true, data: keywordFixture } })
    const alone = await inject('POST', '/api/items', { q: 'synphoneo', offset: 0, limit: 50 })
    const combined = await inject('POST', '/api/items', {
      q: 'synphoneo',
      cameraIds: [182],
      ratings: [5],
      from: 100,
      itemType: 'video',
      offset: 0,
      limit: 50,
    })
    expect(combined.body).toBe(alone.body)
    const calls = callsOf(double)
    expect(calls.length).toBe(2)
    for (const call of calls) {
      expect(call.body.camera).toBeUndefined()
      expect(call.body.rating).toBeUndefined()
      expect(call.body.time).toBeUndefined()
    }
  })

  it('keyword count + buckets use Search.Search count_item → pseudo-bucket', async () => {
    const { inject, double } = appWith({ defaultEnvelope: { success: true, data: countFixture } })
    const count = await inject('POST', '/api/count', { q: 'synphoneo' })
    expect(count.json()).toEqual({ total: 40 })
    const buckets = await inject('POST', '/api/buckets', { q: 'synphoneo' })
    expect(buckets.json()).toEqual([{ year: 0, month: 0, count: 40 }])
    expect(callsOf(double).every((c) => c.method === 'count_item')).toBe(true)
  })
})

describe('POST /api/items — pages, mapping, no list caching (VAL-GW-002/006/016)', () => {
  it('returns the Page DTO with offset echoed; rows map to Assets; side cache filled (D24)', async () => {
    const { inject, app, double } = appWith({ defaultEnvelope: { success: true, data: pageFixture } })
    const res = await inject('POST', '/api/items', { space: 'personal', offset: 0, limit: 50 })
    expect(res.statusCode).toBe(200)
    const page = res.json() as { offset: number; items: Array<Record<string, unknown>> }
    expect(page.offset).toBe(0)
    expect(page.items.length).toBe(pageFixture.list.length)
    expect(page.items[0]).toMatchObject({ id: 260945, type: 'photo' })
    expect(app.recentAssets.lookup(assetSideKey(DATA_NS, 'personal', 260945))?.unitId).toBe(260729)
    const call = callsOf(double)[0]
    expect(call?.api).toBe('SYNO.Foto.Browse.Item')
    expect(call?.method).toBe('list_with_filter')
    expect(call?.body.sort_by).toBe('takentime')
    expect(call?.body.sort_direction).toBe('desc')
    expect(JSON.parse(call?.body.additional ?? '')).toEqual([
      'thumbnail',
      'resolution',
      'orientation',
      'video_meta',
    ])
  })

  it('repeated identical /api/items calls EACH hit the NAS (lists are never cached)', async () => {
    const { inject, double } = appWith({ defaultEnvelope: { success: true, data: pageFixture } })
    await inject('POST', '/api/items', { space: 'personal' })
    await inject('POST', '/api/items', { space: 'personal' })
    expect(callsOf(double).filter((c) => c.method === 'list_with_filter').length).toBe(2)
  })

  it('page 2 with offset 200 requests the right window', async () => {
    const { inject, double } = appWith({ defaultEnvelope: { success: true, data: pageFixture } })
    await inject('POST', '/api/items', { space: 'personal', offset: 200, limit: 200 })
    const call = callsOf(double)[0]
    expect(call?.body.offset).toBe('200')
    expect(call?.body.limit).toBe('200')
  })

  it('folderId WITHOUT includeSub → list_with_filter folder_filter (recursive, VAL-FLT-016 chip path)', async () => {
    const { inject, double } = appWith({ defaultEnvelope: { success: true, data: pageFixture } })
    await inject('POST', '/api/items', { space: 'personal', folderId: 10304, offset: 0, limit: 50 })
    const call = callsOf(double)[0]
    expect(call?.api).toBe('SYNO.Foto.Browse.Item')
    expect(call?.method).toBe('list_with_filter')
    expect(JSON.parse(call?.body.folder_filter ?? '')).toEqual([10304])
  })

  it('folderId + includeSub:false → PLAIN list with scalar folder_id (direct-only, folders view)', async () => {
    const { inject, double } = appWith({ defaultEnvelope: { success: true, data: pageFixture } })
    await inject('POST', '/api/items', { space: 'personal', folderId: 10304, includeSub: false, offset: 0, limit: 50 })
    const call = callsOf(double)[0]
    expect(call?.api).toBe('SYNO.Foto.Browse.Item')
    expect(call?.method).toBe('list')
    expect(call?.body.folder_id).toBe('10304')
    expect(call?.body.folder_filter).toBeUndefined()
    expect(call?.body.sort_by).toBe('takentime')
    expect(call?.body.sort_direction).toBe('desc')
  })

  it('folderId + includeSub:true → list_with_filter folder_filter (recursive)', async () => {
    const { inject, double } = appWith({ defaultEnvelope: { success: true, data: pageFixture } })
    await inject('POST', '/api/items', { space: 'personal', folderId: 10292, includeSub: true, offset: 0, limit: 50 })
    const call = callsOf(double)[0]
    expect(call?.method).toBe('list_with_filter')
    expect(JSON.parse(call?.body.folder_filter ?? '')).toEqual([10292])
  })
})

describe('POST /api/count', () => {
  it('count_with_filter → { total } (VAL-GW-006)', async () => {
    const { inject, double } = appWith({ defaultEnvelope: { success: true, data: countAll } })
    const res = await inject('POST', '/api/count', { space: 'personal' })
    expect(res.json()).toEqual({ total: 20066 })
    expect(callsOf(double)[0]?.method).toBe('count_with_filter')
  })

  it('count forwards filter conditions with official names', async () => {
    const { inject, double } = appWith({ defaultEnvelope: { success: true, data: { count: 346 } } })
    await inject('POST', '/api/count', { from: 1682899200, to: 1685577600, cameraIds: [182] })
    const body = callsOf(double)[0]?.body
    expect(JSON.parse(body?.time ?? '')).toEqual([{ start_time: 1682899200, end_time: 1685663999 }])
    expect(JSON.parse(body?.camera ?? '')).toEqual([182])
  })

  it('folderId + includeSub:false → PLAIN count with scalar folder_id (direct-only)', async () => {
    const { inject, double } = appWith({ defaultEnvelope: { success: true, data: { count: 334 } } })
    const res = await inject('POST', '/api/count', { space: 'personal', folderId: 10304, includeSub: false })
    expect(res.json()).toEqual({ total: 334 })
    const call = callsOf(double)[0]
    expect(call?.api).toBe('SYNO.Foto.Browse.Item')
    expect(call?.method).toBe('count')
    expect(call?.body.folder_id).toBe('10304')
    expect(call?.body.folder_filter).toBeUndefined()
  })

  it('folderId + includeSub:true → count_with_filter folder_filter (recursive)', async () => {
    const { inject, double } = appWith({ defaultEnvelope: { success: true, data: { count: 4009 } } })
    const res = await inject('POST', '/api/count', { space: 'personal', folderId: 10292, includeSub: true })
    expect(res.json()).toEqual({ total: 4009 })
    const call = callsOf(double)[0]
    expect(call?.method).toBe('count_with_filter')
    expect(JSON.parse(call?.body.folder_filter ?? '')).toEqual([10292])
  })
})

describe('space routing (VAL-GW-011/027/028 unit leg)', () => {
  it('absent space → personal SYNO.Foto.* APIs (never FotoTeam)', async () => {
    const { inject, double } = appWith({ defaultEnvelope: { success: true, data: pageFixture } })
    await inject('POST', '/api/items', { offset: 0, limit: 10 })
    expect(callsOf(double)[0]?.api.startsWith('SYNO.FotoTeam.')).toBe(false)
    expect(callsOf(double)[0]?.api.startsWith('SYNO.Foto.')).toBe(true)
  })

  it('space=shared routes buckets/items/count to SYNO.FotoTeam.* and 801 → graceful empties', async () => {
    const { inject, double } = appWith({ defaultEnvelope: { success: false, error: { code: 801 } } })
    const buckets = await inject('POST', '/api/buckets', { space: 'shared' })
    expect(buckets.statusCode).toBe(200)
    expect(buckets.json()).toEqual([])

    const items = await inject('POST', '/api/items', { space: 'shared', offset: 0, limit: 50 })
    expect(items.statusCode).toBe(200)
    expect(items.json()).toEqual({ offset: 0, items: [] })

    const count = await inject('POST', '/api/count', { space: 'shared' })
    expect(count.statusCode).toBe(200)
    expect(count.json()).toEqual({ total: 0 })

    const apis = callsOf(double).map((c) => c.api)
    expect(apis.every((api) => api.startsWith('SYNO.FotoTeam.'))).toBe(true)
    expect(apis).toContain('SYNO.FotoTeam.Browse.Timeline')
    expect(apis).toContain('SYNO.FotoTeam.Browse.Item')
  })

  it('keyword + shared routes to SYNO.FotoTeam.Search.Search (VAL-GW-028 unit leg)', async () => {
    const { inject, double } = appWith({ defaultEnvelope: { success: false, error: { code: 801 } } })
    const items = await inject('POST', '/api/items', { space: 'shared', q: 'synphoneo', offset: 0, limit: 50 })
    expect(items.statusCode).toBe(200)
    expect(items.json()).toEqual({ offset: 0, items: [] })
    const count = await inject('POST', '/api/count', { space: 'shared', q: 'synphoneo' })
    expect(count.json()).toEqual({ total: 0 })
    const buckets = await inject('POST', '/api/buckets', { space: 'shared', q: 'synphoneo' })
    expect(buckets.json()).toEqual([])
    expect(callsOf(double).every((c) => c.api === 'SYNO.FotoTeam.Search.Search')).toBe(true)
  })

  it('shared errors OTHER than 801 stay honest (mapped envelope)', async () => {
    const { inject } = appWith({ defaultEnvelope: { success: false, error: { code: 119 } } })
    const res = await inject('POST', '/api/buckets', { space: 'shared' })
    expect(res.statusCode).toBe(401) // 119 maps to session expiry regardless of space
  })
})

describe('validation + headers (VAL-GW-009/017)', () => {
  it('malformed bodies → 400 envelope with ZERO NAS calls', async () => {
    const { inject, double } = appWith()
    for (const payload of [
      { space: 'nope' },
      { from: 'x' },
      { cameraIds: 'x' },
      { offset: -1, space: 'personal' },
      { limit: 99999 },
    ]) {
      const url = 'limit' in payload || 'offset' in payload ? '/api/items' : '/api/buckets'
      const res = await inject('POST', url, payload)
      expect(res.statusCode, JSON.stringify(payload)).toBe(400)
      expect(res.json()).toHaveProperty('message')
    }
    expect(double.calls.length).toBe(0)
  })

  it('array-body Filter → 400 with ZERO NAS calls (misc-gateway-nits #3)', async () => {
    const { inject, double } = appWith()
    for (const payload of [[], ['personal'], 42]) {
      const res = await inject('POST', '/api/items', payload)
      expect(res.statusCode, JSON.stringify(payload)).toBe(400)
      expect(res.json()).toHaveProperty('message')
    }
    expect(double.calls.length).toBe(0)
  })

  it('extra junk fields never reach the NAS (VAL-GW-009)', async () => {
    const { inject, double } = appWith({ defaultEnvelope: { success: true, data: countAll } })
    await inject('POST', '/api/items', {
      space: 'personal',
      method: 'set',
      filename: 'hacked',
      cameraIds: [182],
      offset: 0,
      limit: 10,
    })
    const body = callsOf(double)[0]?.body
    expect(body?.method).toBe('list_with_filter') // not the injected 'set'
    expect(body?.filename).toBeUndefined()
  })

  it('all JSON data endpoints carry Cache-Control: no-store (VAL-GW-017)', async () => {
    const { inject } = appWith({
      defaultEnvelope: { success: true, data: pageFixture },
    })
    const items = await inject('POST', '/api/items', { space: 'personal' })
    expect(items.headers['cache-control']).toBe('no-store')
    const buckets = await inject('POST', '/api/buckets', { space: 'personal' })
    expect(buckets.headers['cache-control']).toBe('no-store')
  })
})

describe('queue overflow 503 with NAS discipline (VAL-GW-013 unit leg)', () => {
  it('flood beyond the small queue → some 503s; transport never exceeds 2 concurrent', async () => {
    const { inject, maxConcurrent } = appWith({
      defaultEnvelope: { success: true, data: pageFixture },
      delayMs: 100,
      maxQueue: 5,
    })
    const responses = await Promise.all(
      Array.from({ length: 30 }, () => inject('POST', '/api/items', { space: 'personal' })),
    )
    const statuses = responses.map((r) => r.statusCode)
    expect(statuses.some((s) => s === 503)).toBe(true)
    expect(statuses.some((s) => s === 200)).toBe(true)
    expect(statuses.every((s) => s !== 500)).toBe(true)
    expect(maxConcurrent()).toBeLessThanOrEqual(2)
  })
})
