import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { loadConfig } from '../../src/config.js'
import { buildApp } from '../../src/server.js'
import { DID_COOKIE, SESSION_COOKIE } from '../../src/sessions.js'
import { captureLogs } from '../unit/helpers/fakeDsm.js'

/**
 * Real-NAS integration tests for the six data endpoints (single-fork,
 * serialized — NAS discipline). Login uses the saved device token
 * (.fixtures/nas-did.json, tools TOTP login seeds it) — no human OTP.
 * Every assertion reads behavior over the wire; caches are proven via the
 * captured pino log (per-call api/method/result lines).
 */

const didFile = join(import.meta.dirname, '../../../.fixtures/nas-did.json')
const deviceDid: string | null = existsSync(didFile)
  ? (JSON.parse(readFileSync(didFile, 'utf8')) as { did?: string }).did ?? null
  : null

const account = process.env.NAS_ACCOUNT ?? ''
const password = process.env.NAS_PASSWORD ?? ''
const runnable = deviceDid !== null && account !== '' && password !== ''

const capture = captureLogs()
const app = buildApp(loadConfig(), {
  logStream: capture.stream,
  // Functional real-NAS checks should not inherit the production 10s UX
  // deadline; slower test appliances occasionally cross it under load.
  dsmTimeouts: { list: 30_000 },
})

type InjectResponse = Awaited<ReturnType<typeof app.inject>>

let sessionCookie: string | null = null

function cookiesOf(res: InjectResponse): string[] {
  const header = res.headers['set-cookie']
  if (header === undefined) return []
  return Array.isArray(header) ? header.map(String) : [String(header)]
}

function sessionCookieOf(res: InjectResponse): string | null {
  const found = cookiesOf(res).find((c) => c.startsWith(`${SESSION_COOKIE}=`))
  return found ? found.slice(SESSION_COOKIE.length + 1).split(';')[0] : null
}

async function login(): Promise<InjectResponse> {
  return app.inject({
    method: 'POST',
    url: '/api/login',
    headers: { cookie: `${DID_COOKIE}=${app.sessions.signRememberCookie(deviceDid ?? '')}` },
    payload: { account, password },
  })
}

function get(url: string): Promise<InjectResponse> {
  return app.inject({ method: 'GET', url, headers: { cookie: `${SESSION_COOKIE}=${sessionCookie}` } })
}

function post(url: string, payload: object | undefined): Promise<InjectResponse> {
  return app.inject({
    method: 'POST',
    url,
    headers: { cookie: `${SESSION_COOKIE}=${sessionCookie}` },
    payload,
  })
}

type AnyObject = Record<string, unknown>

function logCalls(from = 0): Array<AnyObject> {
  return capture.lines().slice(from).filter((line) => typeof line.api === 'string')
}

function countCalls(apiSuffix: string, method?: string, from = 0): number {
  return logCalls(from).filter(
    (line) =>
      String(line.api).endsWith(apiSuffix) && (method === undefined || line.method === method),
  ).length
}

const d = runnable ? describe : describe.skip

d('gateway data endpoints against the REAL NAS (seeded 20k library)', () => {
  beforeAll(async () => {
    await app.dsm.initApiInfo()
    const res = await login()
    expect(res.statusCode).toBe(204)
    sessionCookie = sessionCookieOf(res)
    expect(sessionCookie).not.toBeNull()
  }, 60_000)

  afterAll(async () => {
    if (sessionCookie !== null) await post('/api/logout', undefined)
    await app.dsm.close()
  })

  it('VAL-GW-002: POST /api/items page conforms to the §8.3 Asset shape', { timeout: 60_000 }, async () => {
    const res = await post('/api/items', { space: 'personal', offset: 0, limit: 50 })
    expect(res.statusCode).toBe(200)
    expect(res.headers['cache-control']).toBe('no-store')
    const page = res.json() as { offset: number; items: Array<AnyObject> }
    expect(page.offset).toBe(0)
    expect(page.items.length).toBe(50)

    const allowed = new Set([
      'id', 'filename', 'type', 'takenAt', 'folderId', 'cacheKey', 'thumb', 'width', 'height', 'orientation', 'rating', 'duration',
    ])
    for (const item of page.items) {
      const keys = Object.keys(item)
      for (const key of keys) expect(allowed.has(key), `leaked field ${key}`).toBe(true)
      for (const key of ['id', 'type', 'takenAt', 'folderId', 'cacheKey', 'thumb']) {
        expect(item[key] !== undefined, `missing ${key}`).toBe(true)
      }
      expect(typeof item.id).toBe('number')
      expect(['photo', 'video', 'live']).toContain(item.type)
      expect(Number.isInteger(item.takenAt)).toBe(true)
      expect(typeof item.folderId).toBe('number')
      expect(String(item.cacheKey)).toMatch(/^\d+_\d+$/)
      const thumb = item.thumb as AnyObject
      expect(typeof thumb.sm).toBe('boolean')
      expect(typeof thumb.m).toBe('boolean')
      expect(typeof thumb.xl).toBe('boolean')
      expect('rating' in item).toBe(false) // D25: rows carry no rating
    }

    // Cross-check: the item's folder subtree year matches takenAt's UTC year
    // (D12 — official time is local-as-UTC; folders are organized by that year).
    const takenAtYear = new Date((page.items[0].takenAt as number) * 1000).getUTCFullYear()
    const roots = (await get('/api/folders')).json() as Array<{ id: number; name: string }>
    const yearFolder = roots.find((f) => f.name === String(takenAtYear))
    expect(yearFolder).toBeDefined()
    const yearChildren = (
      await get(`/api/folders?parent=${yearFolder?.id}`)
    ).json() as Array<{ id: number }>
    expect(yearChildren.some((f) => f.id === (page.items[0].folderId as number))).toBe(true)
  })

  it('VAL-GW-004: buckets descending + seeded per-year distribution (±10)', { timeout: 60_000 }, async () => {
    const res = await post('/api/buckets', { space: 'personal' })
    expect(res.statusCode).toBe(200)
    const buckets = res.json() as Array<{ year: number; month: number; count: number }>
    expect(buckets.length).toBeGreaterThan(100)
    for (let i = 1; i < buckets.length; i++) {
      const [prev, cur] = [buckets[i - 1], buckets[i]]
      expect(prev.year > cur.year || (prev.year === cur.year && prev.month > cur.month)).toBe(true)
    }
    const byYear = new Map<number, number>()
    for (const b of buckets) byYear.set(b.year, (byYear.get(b.year) ?? 0) + b.count)
    const expected: Array<[number, number]> = [
      [2017, 300], [2018, 3000], [2019, 900], [2020, 1200], [2021, 1500],
      [2022, 2000], [2023, 4000], [2024, 3000], [2025, 2500], [2026, 1600],
    ]
    for (const [year, seed] of expected) {
      expect(Math.abs((byYear.get(year) ?? 0) - seed)).toBeLessThanOrEqual(10)
    }
  })

  it('VAL-GW-006: pagination disjoint + count consistent with bucket sum', { timeout: 120_000 }, async () => {
    const page1 = (await post('/api/items', { space: 'personal', offset: 0, limit: 200 })).json() as {
      items: Array<{ id: number }>
    }
    const page2Res = await post('/api/items', { space: 'personal', offset: 200, limit: 200 })
    expect(page2Res.statusCode).toBe(200)
    const page2 = page2Res.json() as { offset: number; items: Array<{ id: number }> }
    expect(page2.offset).toBe(200)
    expect(page2.items.length).toBeLessThanOrEqual(200)
    const ids1 = new Set(page1.items.map((i) => i.id))
    for (const item of page2.items) expect(ids1.has(item.id), `dup id ${item.id}`).toBe(false)

    const count = (await post('/api/count', { space: 'personal' })).json() as { total: number }
    const buckets = (await post('/api/buckets', { space: 'personal' })).json() as Array<{ count: number }>
    const bucketSum = buckets.reduce((sum, b) => sum + b.count, 0)
    expect(Math.abs(count.total - bucketSum)).toBeLessThanOrEqual(20)
  })

  it('VAL-GW-016: identical buckets → 1 Timeline call; different Filter → fresh call; items never cached', { timeout: 120_000 }, async () => {
    // The full-library buckets from VAL-GW-004/006 are already cached (same body).
    const before = countCalls('Browse.Timeline')
    const again = await post('/api/buckets', { space: 'personal' })
    expect(again.statusCode).toBe(200)
    // Warm body → zero NEW Timeline calls:
    expect(countCalls('Browse.Timeline') - before).toBe(0)

    // A different Filter forces its own NAS call:
    const filtered = await post('/api/buckets', { space: 'personal', from: 1609459200, to: 1640995199 }) // 2021
    expect(filtered.statusCode).toBe(200)
    expect(countCalls('Browse.Timeline') - before).toBe(1)
    expect((filtered.json() as Array<{ year: number }>).every((b) => b.year === 2021)).toBe(true)

    // Negative check: lists are NOT gateway-cached — identical items bodies each hit the NAS.
    const itemsBefore = countCalls('Browse.Item', 'list_with_filter')
    await post('/api/items', { space: 'personal', offset: 0, limit: 1 })
    await post('/api/items', { space: 'personal', offset: 0, limit: 1 })
    expect(countCalls('Browse.Item', 'list_with_filter') - itemsBefore).toBe(2)
  })

  it('VAL-GW-030: 5 concurrent identical bucket requests → exactly 1 NAS call, identical 200s', { timeout: 120_000 }, async () => {
    const before = countCalls('Browse.Timeline')
    const results = await Promise.all([
      post('/api/buckets', { space: 'personal', from: 1577836800, to: 1614556799 }), // 2020 window (cold)
      post('/api/buckets', { space: 'personal', from: 1577836800, to: 1614556799 }),
      post('/api/buckets', { space: 'personal', from: 1577836800, to: 1614556799 }),
      post('/api/buckets', { space: 'personal', from: 1577836800, to: 1614556799 }),
      post('/api/buckets', { space: 'personal', from: 1577836800, to: 1614556799 }),
    ])
    for (const res of results) expect(res.statusCode).toBe(200)
    expect(new Set(results.map((r) => r.body)).size).toBe(1)
    expect(countCalls('Browse.Timeline') - before).toBe(1)
  })

  it('VAL-GW-010: keyword routes to Search.Search, ignores other conditions (D3)', { timeout: 120_000 }, async () => {
    const before = logCalls().length
    const alone = await post('/api/items', { space: 'personal', q: 'synphoneo', offset: 0, limit: 200 })
    expect(alone.statusCode).toBe(200)
    const countRes = await post('/api/count', { space: 'personal', q: 'synphoneo' })
    expect(countRes.json()).toEqual({ total: 40 }) // exactly the 40 seeded synphoneo_* files

    const combined = await post('/api/items', {
      space: 'personal',
      q: 'synphoneo',
      cameraIds: [182],
      ratings: [5],
      from: 0,
      itemType: 'video',
      offset: 0,
      limit: 200,
    })
    expect(combined.statusCode).toBe(200)
    expect(combined.body).toBe(alone.body)

    const window = logCalls().slice(before)
    expect(window.some((l) => l.api === 'SYNO.Foto.Search.Search' && l.method === 'list_item')).toBe(true)
    expect(window.some((l) => l.api === 'SYNO.Foto.Search.Search' && l.method === 'count_item')).toBe(true)
    expect(window.some((l) => String(l.api).includes('Browse.Item list_with_filter'))).toBe(false)
    expect(window.filter((l) => l.api === 'SYNO.Foto.Browse.Item').length).toBe(0)

    const ids = new Set((alone.json() as { items: Array<{ id: number }> }).items.map((i) => i.id))
    expect(ids.size).toBe(40)
  })

  it('VAL-GW-003: video filter returns type video items with duration (seconds)', { timeout: 60_000 }, async () => {
    const res = await post('/api/items', { space: 'personal', itemType: 'video', offset: 0, limit: 50 })
    expect(res.statusCode).toBe(200)
    const page = res.json() as { items: Array<AnyObject> }
    expect(page.items.length).toBeGreaterThan(0)
    for (const item of page.items) expect(item.type).toBe('video')
    const withDuration = page.items.filter((i) => typeof i.duration === 'number')
    expect(withDuration.length).toBeGreaterThan(0)
    expect(withDuration[0].duration).toBeLessThanOrEqual(30) // 10 s clips — seconds, not ms
  })

  it('VAL-GW-005: facets DTO — cameras/lenses present, hasRating true, NO album key (D31)', { timeout: 60_000 }, async () => {
    const res = await get('/api/facets?space=personal')
    expect(res.statusCode).toBe(200)
    const facets = res.json() as {
      camera: Array<{ id: number; name: string }>
      lens: Array<{ name: string }>
      tag: unknown[]
      person: unknown[]
      folder: Array<{ id: number; name: string }>
      hasRating: boolean
    }
    expect(facets.camera.some((c) => c.name.includes('ILCE-7M4'))).toBe(true)
    expect(facets.camera.some((c) => c.name.includes('NIKON D5500'))).toBe(true)
    expect(facets.lens.some((l) => l.name.includes('FE 35mm F1.4 GM'))).toBe(true)
    expect(facets.hasRating).toBe(true)
    expect(Array.isArray(facets.tag)).toBe(true)
    expect(Array.isArray(facets.person)).toBe(true)
    // VAL-FLT-016: folder facet present with the fixture year folders.
    expect(facets.folder.some((f) => f.name === '2023')).toBe(true)
    // D31: the album dimension is hidden — the key must be absent (UI rule
    // VAL-FLT-002 hides the button), never an empty array pretending.
    expect('album' in facets).toBe(false)
  })

  it('VAL-GW-015: facet cache — repeated calls stay at ONE Search.Filter list NAS call', { timeout: 30_000 }, async () => {
    const before = countCalls('Search.Filter')
    const first = await get('/api/facets?space=personal')
    const second = await get('/api/facets?space=personal')
    expect(second.body).toBe(first.body)
    expect(countCalls('Search.Filter') - before).toBe(0) // cached within TTL
  })

  it('VAL-AUTH-015: cookieless request on a WARM facet cache → 401, no NAS call', { timeout: 30_000 }, async () => {
    const warm = await get('/api/facets?space=personal')
    expect(warm.statusCode).toBe(200)
    const afterWarm = countCalls('Search.Filter')

    const cookieless = await app.inject({ method: 'GET', url: '/api/facets?space=personal' })
    expect(cookieless.statusCode).toBe(401)
    expect(cookieless.body).not.toContain('hasRating')
    expect(countCalls('Search.Filter') - afterWarm).toBe(0) // the 401 never reached the NAS
  })

  it('VAL-GW-022: EXIF map for a Sony item — camera/lens/date present', { timeout: 120_000 }, async () => {
    const facets = (await get('/api/facets?space=personal')).json() as {
      camera: Array<{ id: number; name: string }>
    }
    const sony = facets.camera.find((c) => c.name.includes('ILCE-7M4'))
    expect(sony).toBeDefined()
    const page = (
      await post('/api/items', { space: 'personal', cameraIds: [sony?.id], offset: 0, limit: 5 })
    ).json() as { items: Array<{ id: number }> }
    expect(page.items.length).toBeGreaterThan(0)

    const exifRes = await get(`/api/exif/${page.items[0].id}`)
    expect(exifRes.statusCode).toBe(200)
    const exif = exifRes.json() as Record<string, string>
    expect(exif.Model).toContain('ILCE-7M4')
    expect(exif['Lens Model']).toBeDefined()
    expect(exif['Date and Time (original)']).toMatch(/^\d{4}:\d{2}:\d{2} /)
  })

  it('VAL-GW-027: absent space behaves identically to space=personal', { timeout: 60_000 }, async () => {
    const absent = await post('/api/items', { offset: 0, limit: 1 })
    const explicit = await post('/api/items', { space: 'personal', offset: 0, limit: 1 })
    expect(absent.statusCode).toBe(200)
    expect(absent.body).toBe(explicit.body)
    const bucketsAbsent = await post('/api/buckets', {})
    const bucketsExplicit = await post('/api/buckets', { space: 'personal' })
    expect(bucketsAbsent.body).toBe(bucketsExplicit.body)
    // No shared-space routing ever fired for the absent-space calls (the
    // shared tests run later in this file — until now zero Team calls exist).
    expect(logCalls().some((l) => String(l.api).startsWith('SYNO.FotoTeam.'))).toBe(false)
  })

  it('VAL-GW-011: space=shared → FotoTeam APIs + graceful empty DTOs (isolated account)', { timeout: 120_000 }, async () => {
    const before = logCalls().length
    const buckets = await post('/api/buckets', { space: 'shared' })
    const items = await post('/api/items', { space: 'shared', offset: 0, limit: 50 })
    const count = await post('/api/count', { space: 'shared' })
    const facets = await get('/api/facets?space=shared')
    const folders = await get('/api/folders?space=shared')

    for (const res of [buckets, items, count, facets, folders]) {
      expect(res.statusCode).toBe(200)
      expect(JSON.stringify(res.json())).not.toContain('stack')
    }
    expect(buckets.json()).toEqual([])
    expect(items.json()).toEqual({ offset: 0, items: [] })
    expect(count.json()).toEqual({ total: 0 })
    expect(folders.json()).toEqual([])
    const facetsBody = facets.json() as { hasRating: boolean; camera: unknown[] }
    expect(facetsBody.hasRating).toBe(false)
    expect(facetsBody.camera).toEqual([])

    const window = logCalls().slice(before)
    const teamCalls = window.filter((l) => String(l.api).startsWith('SYNO.FotoTeam.'))
    expect(teamCalls.length).toBeGreaterThan(0)
    expect(window.some((l) => !String(l.api).startsWith('SYNO.FotoTeam.') && String(l.api).startsWith('SYNO.Foto.'))).toBe(false)
  })

  it('VAL-GW-028: keyword + shared → SYNO.FotoTeam.Search.Search + graceful empties', { timeout: 60_000 }, async () => {
    const before = logCalls().length
    const items = await post('/api/items', { space: 'shared', q: 'synphoneo', offset: 0, limit: 50 })
    const count = await post('/api/count', { space: 'shared', q: 'synphoneo' })
    const buckets = await post('/api/buckets', { space: 'shared', q: 'synphoneo' })

    for (const res of [items, count, buckets]) expect(res.statusCode).toBe(200)
    expect(items.json()).toEqual({ offset: 0, items: [] })
    expect(count.json()).toEqual({ total: 0 })
    expect(buckets.json()).toEqual([])

    const window = logCalls().slice(before)
    expect(window.some((l) => l.api === 'SYNO.FotoTeam.Search.Search' && l.method === 'list_item')).toBe(true)
    expect(window.some((l) => l.api === 'SYNO.FotoTeam.Search.Search' && l.method === 'count_item')).toBe(true)
    expect(window.some((l) => l.api === 'SYNO.Foto.Search.Search')).toBe(false)
  })

  it('VAL-FLT-026: every personal-space NAS call succeeded with official params (no 400-class NAS errors)', () => {
    const personalCalls = logCalls().filter((l) => String(l.api).startsWith('SYNO.Foto.'))
    expect(personalCalls.length).toBeGreaterThan(10)
    for (const line of personalCalls) {
      expect(line.result, JSON.stringify(line)).toBe('ok')
      expect(Array.isArray(line.paramKeys)).toBe(true) // param NAMES logged, values never
    }
    const apis = new Set(personalCalls.map((l) => `${String(l.api)} ${String(l.method)}`))
    expect(apis.has('SYNO.Foto.Browse.Item list_with_filter')).toBe(true)
    expect(apis.has('SYNO.Foto.Browse.Item count_with_filter')).toBe(true)
    expect(apis.has('SYNO.Foto.Browse.Timeline get')).toBe(true)
    expect(apis.has('SYNO.Foto.Search.Filter list')).toBe(true)
    expect(apis.has('SYNO.Foto.Search.Search list_item')).toBe(true)
    expect(apis.has('SYNO.Foto.Search.Search count_item')).toBe(true)
    expect(apis.has('SYNO.Foto.Browse.Folder list')).toBe(true)
    expect(apis.has('SYNO.Foto.Browse.Item get_exif')).toBe(true)
    // D31: the album dimension is hidden — the personal data flow never calls
    // the album API (no album-items method exists on this DSM build).
    expect(apis.has('SYNO.Foto.Browse.Album list')).toBe(false)
  })

  it('no secrets anywhere in the log across the whole data flow (VAL-GW-025)', () => {
    const text = capture.text()
    expect(text).not.toContain(password)
    expect(text).not.toContain(deviceDid ?? 'impossible')
    expect(text).not.toContain('_sid=')
    expect(text).not.toContain('passwd')
  })
})
