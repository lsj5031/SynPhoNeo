import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { loadConfig } from '../../../src/config.js'
import { DsmClient } from '../../../src/dsm/client.js'
import { FacetCache } from '../../../src/caches.js'
import { buildApp } from '../../../src/server.js'
import { SESSION_COOKIE } from '../../../src/sessions.js'
import { createTransportDouble, silentLogger, type TransportDouble } from '../helpers/fakeDsm.js'

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(`test/fixtures/${name}`, 'utf8')) as unknown

const facetsFixture = fixture('search-filter-list.json')
const folderFixture = fixture('folder-list.json')

interface Call {
  api: string
  method: string
}

function callsOf(double: TransportDouble): Call[] {
  return double.calls.map((req) => {
    const body = double.bodyOf(req)
    return { api: body.api ?? '', method: body.method ?? '' }
  })
}

function appWith(
  options: { envelope?: unknown; delayMs?: number; facetTtlSeconds?: number; queueFixtures?: boolean } = {},
) {
  const double = createTransportDouble()
  // FIFO: call 1 = Search.Filter list (facets), call 2 = Folder list id=0
  // (folder facet). Browse.Album is NOT called since D31 (album hidden).
  if (options.queueFixtures !== false) {
    double.enqueue(
      { kind: 'json', envelope: { success: true, data: facetsFixture } },
      { kind: 'json', envelope: { success: true, data: folderFixture } },
      { kind: 'json', envelope: { success: true, data: { list: [] } } },
    )
  }
  double.setDefault(options.envelope ?? { success: true, data: { list: [] } }, options.delayMs)
  const config = loadConfig({
    NAS_URL: 'https://nas.test:5001',
    ...(options.facetTtlSeconds !== undefined ? { FACET_TTL: String(options.facetTtlSeconds) } : {}),
  })
  const dsm = new DsmClient({ config, logger: silentLogger, transport: double.transport })
  const app = buildApp(config, { dsm })
  const cookie = app.sessions.createSession({ sid: 'SID-FACETS' })
  const inject = (url: string) =>
    app.inject({ method: 'GET', url, headers: { cookie: `${SESSION_COOKIE}=${cookie}` } })
  return { app, double, inject, cookie, dsm }
}

describe('GET /api/facets — DTO + caching (VAL-GW-015 unit leg)', () => {
  it('maps the populated fixture; hasRating true; second call cached (byte-identical, no new NAS call)', async () => {
    const { inject, double, dsm } = appWith()
    const call = vi.spyOn(dsm, 'call')
    const first = await inject('/api/facets?space=personal')
    expect(first.statusCode).toBe(200)
    expect(call).toHaveBeenCalledWith('SYNO.Foto.Search.Filter', 'list', {}, expect.objectContaining({ timeoutMs: 30_000 }))
    const facets = first.json() as {
      camera: Array<{ name: string }>
      folder: Array<{ id: number; name: string }>
      hasRating: boolean
    }
    expect(facets.camera.some((c) => c.name.includes('ILCE-7M4'))).toBe(true)
    expect(facets.hasRating).toBe(true)
    expect(facets.folder).toHaveLength(11)
    expect(facets.folder[0]).toEqual({ id: 10370, name: '2017' })
    // D31: the album dimension is hidden — no album key, no Browse.Album call.
    expect('album' in facets).toBe(false)

    const second = await inject('/api/facets?space=personal')
    expect(second.body).toBe(first.body)
    expect(callsOf(double).filter((c) => c.method === 'list' && c.api.endsWith('Search.Filter')).length).toBe(1)
    expect(callsOf(double).filter((c) => c.api.endsWith('Browse.Folder')).length).toBe(2)
    expect(callsOf(double).filter((c) => c.api.endsWith('Browse.Album')).length).toBe(0)
  })

  it('one TTL window = one Search.Filter list call per space; different space fetches separately', async () => {
    const { inject, double } = appWith()
    await inject('/api/facets')
    await inject('/api/facets?space=shared')
    const filterCalls = callsOf(double).filter((c) => c.api.endsWith('Search.Filter'))
    expect(filterCalls.length).toBe(2)
    expect(filterCalls[0]?.api).toBe('SYNO.Foto.Search.Filter')
    expect(filterCalls[1]?.api).toBe('SYNO.FotoTeam.Search.Filter')
  })

  it('caches facets per SESSION, not per space (audit issue 2)', async () => {
    const double = createTransportDouble()
    double.enqueue(
      { kind: 'json', envelope: { success: true, data: facetsFixture } },
      { kind: 'json', envelope: { success: true, data: folderFixture } },
      { kind: 'json', envelope: { success: true, data: { list: [] } } },
      { kind: 'json', envelope: { success: true, data: facetsFixture } },
      { kind: 'json', envelope: { success: true, data: folderFixture } },
      { kind: 'json', envelope: { success: true, data: { list: [] } } },
    )
    const config = loadConfig({ NAS_URL: 'https://nas.test:5001' })
    const dsm = new DsmClient({ config, logger: silentLogger, transport: double.transport })
    const app = buildApp(config, { dsm })
    const cookieA = app.sessions.createSession({ sid: 'SID-A', cacheNs: 'NS-A' })
    const cookieB = app.sessions.createSession({ sid: 'SID-B', cacheNs: 'NS-B' })
    const inject = (cookie: string) =>
      app.inject({
        method: 'GET',
        url: '/api/facets?space=personal',
        headers: { cookie: `${SESSION_COOKIE}=${cookie}` },
      })
    await inject(cookieA)
    await inject(cookieA) // A repeats: cache hit, no further NAS call
    await inject(cookieB) // B must NOT reuse A's cached facets
    const filterCalls = callsOf(double).filter((c) => c.api.endsWith('Search.Filter'))
    expect(filterCalls.length).toBe(2) // one cold load per SESSION
  })

  it('FACET_TTL expiry refetches (class semantics: expired entries drop)', async () => {
    const cache = new FacetCache(20)
    const value = { person: [], camera: [], lens: [], tag: [], hasRating: true }
    cache.set('personal', value)
    expect(cache.get('personal')).toBe(value)
    await new Promise((resolve) => setTimeout(resolve, 40))
    expect(cache.get('personal')).toBeUndefined()
    cache.set('personal', value)
    expect(cache.get('personal')).toBe(value)
  })

  it('concurrent cold-cache misses coalesce into ONE loader run (single-flight, misc-gateway-nits #4)', async () => {
    const cache = new FacetCache(60_000)
    let loads = 0
    const loader = async () => {
      loads += 1
      await new Promise((resolve) => setTimeout(resolve, 20))
      return { person: [], camera: [], lens: [], tag: [], folder: [], hasRating: true }
    }
    const [a, b, c] = await Promise.all([
      cache.getOrLoad('personal', loader),
      cache.getOrLoad('personal', loader),
      cache.getOrLoad('personal', loader),
    ])
    expect(loads).toBe(1)
    expect(a).toEqual(b)
    expect(b).toEqual(c)
  })

  it('5 CONCURRENT cold-cache requests → one filter load and one folder enumeration', async () => {
    const { double, inject } = appWith({ queueFixtures: false })
    // Delayed steps so every request lands while the first load is in flight.
    double.enqueue(
      { kind: 'json', envelope: { success: true, data: facetsFixture }, delayMs: 30 },
      { kind: 'json', envelope: { success: true, data: folderFixture }, delayMs: 30 },
    )
    const results = await Promise.all(Array.from({ length: 5 }, () => inject('/api/facets?space=personal')))
    for (const res of results) expect(res.statusCode).toBe(200)
    expect(new Set(results.map((r) => r.body)).size).toBe(1)
    expect(callsOf(double).filter((c) => c.api.endsWith('Search.Filter')).length).toBe(1)
    expect(callsOf(double).filter((c) => c.api.endsWith('Browse.Folder')).length).toBe(2)
  })

  it.each(['personal', 'shared'])('facets and the root tree share compatible concurrent %s enumeration', async space => {
    const { app, inject, dsm } = appWith({ queueFixtures: false })
    let finish!: (value: unknown) => void
    const page = new Promise<unknown>(resolve => { finish = resolve })
    const call = vi.spyOn(dsm, 'call').mockImplementation(async (api, _method, params = {}) => {
      if (api.endsWith('Search.Filter')) return facetsFixture
      return params.offset === 0 ? page : { list: [] }
    })
    const root = inject(`/api/folders?space=${space}`)
    const facets = inject(`/api/facets?space=${space}`)
    // Both handlers have run and are waiting on the shared first page.
    await vi.waitFor(() => {
      expect(call.mock.calls.some(args => args[0].endsWith('Search.Filter'))).toBe(true)
      expect(call.mock.calls.some(args => args[0].endsWith('Browse.Folder'))).toBe(true)
    })
    await new Promise(resolve => setImmediate(resolve))
    finish(folderFixture)
    const [treeResponse, facetResponse] = await Promise.all([root, facets])
    expect(treeResponse.statusCode).toBe(200)
    expect(facetResponse.statusCode).toBe(200)
    expect(treeResponse.json()).toHaveLength(11)
    expect((facetResponse.json() as { folder: unknown[] }).folder).toHaveLength(11)
    expect(call.mock.calls.filter(args => args[0].endsWith('Browse.Folder')).map(args => args[2]?.offset)).toEqual([0, 11])
    await app.close()
  })

  it('shared space 801 → 200 + well-formed empty facets (cached; VAL-GW-011 unit leg)', async () => {
    const { inject, double } = appWith({
      envelope: { success: false, error: { code: 801 } },
      queueFixtures: false,
    })
    const first = await inject('/api/facets?space=shared')
    expect(first.statusCode).toBe(200)
    expect(first.json()).toEqual({
      person: [],
      camera: [],
      lens: [],
      tag: [],
      folder: [],
      hasRating: false,
    })
    await inject('/api/facets?space=shared')
    // The graceful empty result caches like any other: exactly one fetch, no
    // Browse.Album call on this path (D31).
    expect(callsOf(double).filter((c) => c.api.endsWith('Search.Filter')).length).toBe(1)
    expect(callsOf(double).filter((c) => c.api.endsWith('Browse.Album')).length).toBe(0)
  })

  it('bad space → 400 without a NAS call', async () => {
    const { inject, double } = appWith()
    const res = await inject('/api/facets?space=team')
    expect(res.statusCode).toBe(400)
    expect(double.calls.length).toBe(0)
  })

  it('no-store header (VAL-GW-017)', async () => {
    const { inject } = appWith()
    const res = await inject('/api/facets')
    expect(res.headers['cache-control']).toBe('no-store')
  })
})

describe('GET /api/facets — auth BEFORE the cache lookup (VAL-AUTH-015)', () => {
  it('no-cookie request on a WARM cache → 401, no facet DTO in the body, no NAS call', async () => {
    const { app, inject, double } = appWith()
    await inject('/api/facets?space=personal') // warm the cache under a live session

    const res = await app.inject({ method: 'GET', url: '/api/facets?space=personal' })
    expect(res.statusCode).toBe(401)
    expect(res.json()).toEqual({ code: 401, message: '登录已过期，请重新登录' })
    expect(res.body).not.toContain('hasRating')
    expect(res.body).not.toContain('ILCE-7M4')
    // The 401 never touched the NAS: still exactly the one warm-up fetch pair.
    expect(callsOf(double).filter((c) => c.api.endsWith('Search.Filter')).length).toBe(1)
  })

  it('logged-out cookie on a WARM cache → 401 with no facet DTO in the body', async () => {
    const { app, inject, double, cookie } = appWith()
    await inject('/api/facets?space=personal') // warm the cache
    app.sessions.destroySession(cookie) // logout tears the session down

    const res = await inject('/api/facets?space=personal')
    expect(res.statusCode).toBe(401)
    expect(res.json()).toEqual({ code: 401, message: '登录已过期，请重新登录' })
    expect(res.body).not.toContain('hasRating')
    expect(res.body).not.toContain('ILCE-7M4')
    expect(callsOf(double).filter((c) => c.api.endsWith('Search.Filter')).length).toBe(1)
  })

  it('after a warm-cache 401, an authed request still serves the CACHED DTO with zero new NAS calls', async () => {
    const { app, inject, double } = appWith()
    await inject('/api/facets?space=personal') // warm
    const unauthed = await app.inject({ method: 'GET', url: '/api/facets?space=personal' })
    expect(unauthed.statusCode).toBe(401)

    const authed = await inject('/api/facets?space=personal')
    expect(authed.statusCode).toBe(200)
    expect(authed.json()).toHaveProperty('hasRating')
    // VAL-GW-015 intact: two authed calls within the TTL → one Search.Filter list.
    expect(callsOf(double).filter((c) => c.api.endsWith('Search.Filter')).length).toBe(1)
  })
})
