import { execFile } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { loadConfig } from '../../src/config.js'
import { buildApp } from '../../src/server.js'
import { DID_COOKIE, SESSION_COOKIE } from '../../src/sessions.js'
import { captureLogs } from '../unit/helpers/fakeDsm.js'

/**
 * Real-NAS integration tests for the media proxy (single-fork, serialized —
 * NAS discipline). Login uses the saved device token — no human OTP.
 * Thumb bytes, immutable headers, readiness-before-NAS, cacheKey staleness,
 * original photo/video downloads, and the semaphore/whitelist log evidence.
 */

const execFileAsync = promisify(execFile)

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
  dsmTimeouts: { list: 30_000 },
})

type InjectResponse = Awaited<ReturnType<typeof app.inject>>
type AnyObject = Record<string, unknown>

interface AssetLite {
  id: number
  type: string
  cacheKey: string
  thumb: { sm: boolean; m: boolean; xl: boolean }
  width?: number
  height?: number
}

let sessionCookie: string | null = null
let tmpDir: string | null = null

function cookiesOf(res: InjectResponse): string[] {
  const header = res.headers['set-cookie']
  if (header === undefined) return []
  return Array.isArray(header) ? header.map(String) : [String(header)]
}

function sessionCookieOf(res: InjectResponse): string | null {
  const found = cookiesOf(res).find((c) => c.startsWith(`${SESSION_COOKIE}=`))
  return found ? found.slice(SESSION_COOKIE.length + 1).split(';')[0] : null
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

function logCalls(from = 0): Array<AnyObject> {
  return capture.lines().slice(from).filter((line) => typeof line.api === 'string')
}

function countCalls(apiSuffix: string, method?: string, from = 0): number {
  return logCalls(from).filter(
    (line) =>
      String(line.api).endsWith(apiSuffix) && (method === undefined || line.method === method),
  ).length
}

async function page(offset: number, limit = 200): Promise<AssetLite[]> {
  const res = await post('/api/items', { space: 'personal', offset, limit })
  expect(res.statusCode).toBe(200)
  return (res.json() as { items: AssetLite[] }).items
}

/** Short-side pixel size via macOS sips (null when unavailable). */
async function pixelSize(file: string): Promise<{ w: number; h: number } | null> {
  try {
    const { stdout } = await execFileAsync('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', file])
    const w = /pixelWidth: (\d+)/.exec(stdout)?.[1]
    const h = /pixelHeight: (\d+)/.exec(stdout)?.[1]
    return w !== undefined && h !== undefined ? { w: Number(w), h: Number(h) } : null
  } catch {
    return null
  }
}

const d = runnable ? describe : describe.skip

d('gateway media proxy against the REAL NAS (seeded 20k library)', () => {
  beforeAll(async () => {
    await app.dsm.initApiInfo()
    const res = await app.inject({
      method: 'POST',
      url: '/api/login',
      headers: { cookie: `${DID_COOKIE}=${app.sessions.signRememberCookie(deviceDid ?? '')}` },
      payload: { account, password },
    })
    expect(res.statusCode).toBe(204)
    sessionCookie = sessionCookieOf(res)
    expect(sessionCookie).not.toBeNull()
  }, 60_000)

  afterAll(async () => {
    if (sessionCookie !== null) await post('/api/logout', undefined)
    await app.dsm.close()
    if (tmpDir !== null) rmSync(tmpDir, { recursive: true, force: true })
  })

  it('VAL-GW-018/017: ready thumb sizes serve JPEG bytes with the EXACT immutable header, correct short sides', { timeout: 120_000 }, async () => {
    const items = await page(0)
    const photo = items.find((i) => i.type === 'photo' && i.thumb.sm && i.thumb.m && i.thumb.xl)
    expect(photo, 'a fully-ready photo in page 1').toBeDefined()

    const expectedShortSide: Record<string, number> = { sm: 240, m: 320 }
    tmpDir = mkdtempSync(join(tmpdir(), 'spn-media-'))
    const savedHeaders: string[] = []
    for (const size of ['sm', 'm', 'xl'] as const) {
      const res = await get(`/api/thumb/${photo?.id}/${photo?.cacheKey}/${size}`)
      expect(res.statusCode, size).toBe(200)
      expect(res.headers['cache-control'], size).toBe('private, max-age=31536000, immutable')
      expect(String(res.headers['content-type']).startsWith('image/'), size).toBe(true)
      expect(res.rawPayload.length, size).toBeGreaterThan(1000)
      // JPEG magic:
      expect(res.rawPayload[0]).toBe(0xff)
      expect(res.rawPayload[1]).toBe(0xd8)
      savedHeaders.push(String(res.headers['cache-control']))

      const file = join(tmpDir, `${size}.jpg`)
      writeFileSync(file, res.rawPayload)
      const dims = await pixelSize(file)
      if (dims !== null) {
        const shortSide = Math.min(dims.w, dims.h)
        if (size === 'xl') {
          // 1280 is the xl CAP — DSM never upscales (D27 evidence: 640×480
          // originals yield a 480-short-side xl even though the DTO is ready).
          const originalShort =
            photo?.width !== undefined && photo?.height !== undefined
              ? Math.min(photo.width, photo.height)
              : 1280
          expect(shortSide, 'xl short side (capped)').toBe(Math.min(1280, originalShort))
        } else {
          expect(shortSide, `${size} short side`).toBe(expectedShortSide[size])
        }
      } else {
        console.warn(`sips unavailable — ${size} dimension check skipped (bytes/type asserted)`)
      }
    }
    // Header must not change between fresh and repeated requests:
    const again = await get(`/api/thumb/${photo?.id}/${photo?.cacheKey}/sm`)
    expect(again.headers['cache-control']).toBe(savedHeaders[0])
  })

  it('VAL-GW-020: stale cacheKey and invalid size rejected with ZERO NAS thumbnail calls', { timeout: 60_000 }, async () => {
    const items = await page(200)
    const photo = items.find((i) => i.type === 'photo' && i.thumb.sm)
    expect(photo).toBeDefined()

    const before = countCalls('Thumbnail')
    const stale = await get(`/api/thumb/${photo?.id}/999999999_0/sm`)
    expect(stale.statusCode).toBe(404)
    expect(stale.headers['content-type']).toContain('application/json')
    expect(countCalls('Thumbnail') - before).toBe(0)

    const badSize = await get(`/api/thumb/${photo?.id}/${photo?.cacheKey}/huge`)
    expect([400, 404]).toContain(badSize.statusCode)
    expect(countCalls('Thumbnail') - before).toBe(0)
  })

  it('VAL-GW-019: not-ready size → 404 with zero NAS calls (readiness-exhaustion fallback noted when untriggerable)', { timeout: 120_000 }, async () => {
    // Scan up to 3 pages for an item whose DTO reports a non-ready size.
    const findNotReady = (items: AssetLite[]): { item: AssetLite; size: 'sm' | 'm' | 'xl' } | null => {
      for (const item of items) {
        for (const size of ['sm', 'm', 'xl'] as const) {
          if (item.thumb[size] === false) return { item, size }
        }
      }
      return null
    }
    let notReady: { item: AssetLite; size: 'sm' | 'm' | 'xl' } | null = null
    for (const offset of [0, 200, 400]) {
      notReady = findNotReady(await page(offset))
      if (notReady !== null) break
    }
    if (notReady === null) {
      // Contract-sanctioned fallback (validation-contract Deferred note):
      // all 20k thumbnails finished generating — the unit suite owns the
      // zero-NAS-call 404 path via the cached-DTO double.
      console.warn('VAL-GW-019 black-box path untriggerable: every DTO size reports ready (indexing complete). Unit coverage owns the assertion.')
      return
    }
    const found: { item: AssetLite; size: 'sm' | 'm' | 'xl' } = notReady
    const before = countCalls('Thumbnail')
    const res = await get(`/api/thumb/${found.item.id}/${found.item.cacheKey}/${found.size}`)
    expect(res.statusCode).toBe(404)
    expect(countCalls('Thumbnail') - before).toBe(0)
  })

  it('VAL-GW-021: /api/original serves the original bytes for a photo AND a video', { timeout: 180_000 }, async () => {
    const items = [...(await page(0)), ...(await page(200)), ...(await page(400))]
    const photo = items.find((i) => i.type === 'photo' && i.thumb.sm)
    const video = items.find((i) => i.type === 'video')
    expect(photo, 'photo sample').toBeDefined()
    expect(video, 'video sample').toBeDefined()

    const photoRes = await get(`/api/original/${photo?.id}`)
    expect(photoRes.statusCode).toBe(200)
    expect(String(photoRes.headers['content-type']).startsWith('image/')).toBe(true)
    // Seeded photos are 30–80 KB:
    expect(photoRes.rawPayload.length).toBeGreaterThan(20_000)
    expect(photoRes.rawPayload.length).toBeLessThan(200_000)
    expect(photoRes.rawPayload[0]).toBe(0xff)
    expect(photoRes.rawPayload[1]).toBe(0xd8)

    const videoRes = await get(`/api/original/${video?.id}`)
    expect(videoRes.statusCode).toBe(200)
    // MP4 magic (ftyp box) and/or the NAS content type:
    const isMp4 = videoRes.rawPayload.subarray(4, 8).toString('latin1') === 'ftyp'
    expect(isMp4 || String(videoRes.headers['content-type']).includes('video/')).toBe(true)
    expect(videoRes.rawPayload.length).toBeGreaterThan(10_000)
  })

  it('VAL-LB-014/015: /api/video serves playable MP4 bytes via the Streaming→Download fallback; unknown id → clean 404', { timeout: 180_000 }, async () => {
    const items = [...(await page(0)), ...(await page(200)), ...(await page(400))]
    const video = items.find((i) => i.type === 'video')
    expect(video, 'video sample').toBeDefined()

    // All 60 seeded MP4s are untranscoded → Streaming 404s for every valid
    // quality → the Download unit_id fallback serves the original MP4
    // (API_MAP §4.5; gateway route mechanic, video-live).
    const res = await get(`/api/video/${video?.id}`)
    expect(res.statusCode).toBe(200)
    expect(String(res.headers['content-type']).includes('video/')).toBe(true)
    expect(res.rawPayload.subarray(4, 8).toString('latin1')).toBe('ftyp')
    expect(res.rawPayload.length).toBeGreaterThan(10_000)

    // Degradation source (VAL-LB-015): unknown id → clean 404 JSON envelope.
    const missing = await get('/api/video/999999999')
    expect(missing.statusCode).toBe(404)
    expect(missing.headers['content-type']).toContain('application/json')
    expect(missing.json()).toMatchObject({ code: 404 })
    expect(missing.body).not.toContain('stack')
  })

  it('VAL-GW-029: nonexistent/malformed ids → mapped 4xx envelopes; malformed never touch the NAS', { timeout: 60_000 }, async () => {
    // Nonexistent numeric id — recover via authenticated Item.get, then map
    // its empty list to a clean 404 without requesting binary bytes.
    const before = countCalls('')
    const missing = await get('/api/original/999999999')
    expect(missing.statusCode).toBe(404)
    expect(missing.headers['content-type']).toContain('application/json')
    expect(missing.json()).toMatchObject({ code: 404 })
    expect(missing.body).not.toContain('stack')

    const missingThumb = await get('/api/thumb/999999999/999999999_0/sm')
    expect(missingThumb.statusCode).toBe(404)
    expect(missingThumb.json()).toMatchObject({ code: 404 })

    // Malformed path params — 4xx with ZERO NAS calls:
    const malformedBefore = logCalls().length
    for (const url of ['/api/thumb/abc/def/xl', '/api/thumb/1//sm', '/api/original/-1', '/api/original/abc']) {
      const res = await get(url)
      expect([400, 404]).toContain(res.statusCode)
      expect(res.headers['content-type']).toContain('application/json')
      expect(res.body).not.toContain('stack')
    }
    expect(logCalls().slice(malformedBefore).length).toBe(0)
    expect(countCalls('')).toBe(before + 2) // one bounded Item.get for each missing media request
  })

  it('VAL-GW-012/008/001: parallel thumb load — inFlight never >8, only whitelisted APIs logged, unknown /api/* 404', { timeout: 180_000 }, async () => {
    // Route surface: invented /api/* → 404 without any NAS call; /health unauthenticated 200.
    const beforeUnknown = logCalls().length
    for (const url of ['/api/unknown', '/api/admin', '/api/delete']) {
      const res = await get(url)
      expect(res.statusCode, url).toBe(404)
    }
    const health = await app.inject({ method: 'GET', url: '/health' })
    expect(health.statusCode).toBe(200)
    expect(logCalls().slice(beforeUnknown).length).toBe(0)

    // Method mismatch on a known route (recorded value for the contract note):
    const mismatch = await get('/api/items')
    console.info(`VAL-GW-001 method-mismatch (GET /api/items) observed status: ${mismatch.statusCode}`)
    expect([404, 405]).toContain(mismatch.statusCode)

    // Parallel load: 12 distinct ready sm thumbs at once (NAS sees ≤8 via the
    // gateway semaphore).
    const items = await page(0)
    const readyIds = items
      .filter((i) => i.type === 'photo' && i.thumb.sm)
      .slice(0, 12)
      .map((i) => ({ id: i.id, cacheKey: i.cacheKey }))
    expect(readyIds.length).toBeGreaterThanOrEqual(8)

    // D33: this window targets the COLD-cache NAS-call contract — drop LRU
    // entries earlier tests in this file may have warmed, then assert the
    // parallel load's NAS calls exactly (cache hits asserted separately below).
    app.thumbCache.clear()
    const thumbBefore = countCalls('Thumbnail')
    const responses = await Promise.all(
      readyIds.map((r) => get(`/api/thumb/${r.id}/${r.cacheKey}/sm`)),
    )
    for (const res of responses) expect(res.statusCode).toBe(200)
    expect(countCalls('Thumbnail') - thumbBefore).toBe(readyIds.length)

    // D33 cache contract: repeating a thumb serves from the LRU — 200 with
    // ZERO additional NAS Thumbnail calls.
    const repeat = await get(`/api/thumb/${readyIds[0].id}/${readyIds[0].cacheKey}/sm`)
    expect(repeat.statusCode).toBe(200)
    expect(Buffer.compare(repeat.rawPayload, responses[0].rawPayload)).toBe(0)
    expect(countCalls('Thumbnail') - thumbBefore).toBe(readyIds.length)

    // In-flight counters: per-completion snapshots (logged after release), so
    // the max observes full saturation under queueing but can never exceed 8.
    const inflights = logCalls(thumbBefore === 0 ? 0 : thumbBefore)
      .filter((l) => String(l.api).endsWith('Thumbnail'))
      .map((l) => Number(l.inFlight))
    const maxInFlight = Math.max(...inflights)
    console.info(`VAL-GW-012 observed max Thumbnail inFlight: ${maxInFlight} over ${inflights.length} calls`)
    expect(maxInFlight).toBeLessThanOrEqual(8)

    // Whole-capture whitelist check (VAL-GW-008): every logged API is a read API.
    const whitelist = new Set([
      'SYNO.API.Auth',
      'SYNO.API.Info',
      'SYNO.Foto.Browse.Item',
      'SYNO.Foto.Browse.Timeline',
      'SYNO.Foto.Browse.Folder',
      'SYNO.Foto.Browse.Album',
      'SYNO.Foto.Browse.Person',
      'SYNO.Foto.Search.Filter',
      'SYNO.Foto.Search.Search',
      'SYNO.Foto.Thumbnail',
      'SYNO.Foto.Download',
      'SYNO.Foto.Streaming',
      'SYNO.Foto.Browse.Diff',
      'SYNO.FotoTeam.Browse.Item',
      'SYNO.FotoTeam.Browse.Timeline',
      'SYNO.FotoTeam.Browse.Folder',
      'SYNO.FotoTeam.Browse.Album',
      'SYNO.FotoTeam.Browse.Person',
      'SYNO.FotoTeam.Search.Filter',
      'SYNO.FotoTeam.Search.Search',
      'SYNO.FotoTeam.Thumbnail',
      'SYNO.FotoTeam.Download',
      'SYNO.FotoTeam.Streaming',
    ])
    const apis = new Set(logCalls().map((l) => String(l.api)))
    for (const api of apis) expect(whitelist.has(api), `non-whitelisted API in log: ${api}`).toBe(true)
    const writeLike = logCalls().filter((l) =>
      /\b(set|delete|move|rename|add_tag|remove_tag|set_cover|set_name|set_order|upload)\b/i.test(String(l.method)),
    )
    expect(writeLike.length).toBe(0)
  })
})
