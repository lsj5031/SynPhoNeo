import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  getBuckets,
  getCount,
  getExif,
  getFacets,
  getFolders,
  getHealth,
  getItems,
  login,
  logout,
  originalUrl,
  setUnauthorizedHandler,
  thumbUrl,
  ApiError,
} from '../../../src/api/client'
import type { Filter } from '../../../src/api/types'

/**
 * Typed API client for the gateway DTOs (PRD §8.3). Transport doubles at the
 * fetch boundary (architecture §7 — allowed for error paths and client
 * contract tests; no fake DSM anywhere).
 */

const fetchMock = vi.fn()

afterEach(() => {
  vi.unstubAllGlobals()
  fetchMock.mockReset()
})

function jsonResponse(status: number, body: unknown): Response {
  return {
    status,
    ok: status >= 200 && status < 300,
    json: async () => body,
  } as Response
}

function stubFetch(implementation?: (...args: unknown[]) => Promise<Response>): ReturnType<typeof vi.fn> {
  fetchMock.mockImplementation(
    implementation ?? (async () => jsonResponse(200, {})),
  )
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

const emptyFilter: Filter = {
  space: 'personal',
  albumIds: [],
  personIds: [],
  cameraIds: [],
  lensIds: [],
  tagIds: [],
  ratings: [],
}

describe('api client', () => {
  it('login posts JSON and tolerates 204 with no body', async () => {
    const fetchDouble = stubFetch(async () => new Response(null, { status: 204 }))
    await expect(
      login({ account: 'synphoneo_test', password: 'pw', otp: '123456', remember: true }),
    ).resolves.toBeUndefined()
    expect(fetchDouble).toHaveBeenCalledTimes(1)
    const [url, init] = fetchDouble.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/login')
    expect(init.method).toBe('POST')
    expect(JSON.parse(String(init.body))).toEqual({
      account: 'synphoneo_test',
      password: 'pw',
      otp: '123456',
      remember: true,
    })
  })

  it('logout posts with same-origin credentials', async () => {
    const fetchDouble = stubFetch(async () => new Response(null, { status: 204 }))
    await expect(logout()).resolves.toBeUndefined()
    const [url, init] = fetchDouble.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/logout')
    expect(init.method).toBe('POST')
    expect(init.credentials).toBe('same-origin')
  })

  it('getFacets issues a GET with the space query param', async () => {
    const fetchDouble = stubFetch(async () =>
      jsonResponse(200, { person: [], camera: [], lens: [], tag: [], album: [], hasRating: true }),
    )
    await getFacets('personal')
    const [url] = fetchDouble.mock.calls[0] as [string]
    expect(url).toBe('/api/facets?space=personal')
  })

  it('getItems posts the Filter with offset/limit merged at top level', async () => {
    const fetchDouble = stubFetch(async () => jsonResponse(200, { offset: 200, items: [] }))
    await getItems(emptyFilter, 200, 200)
    const [url, init] = fetchDouble.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/items')
    expect(init.method).toBe('POST')
    expect(JSON.parse(String(init.body))).toEqual({ ...emptyFilter, offset: 200, limit: 200 })
  })

  it('getBuckets and getCount post the Filter as-is', async () => {
    const fetchDouble = stubFetch(async () => jsonResponse(200, []))
    await getBuckets(emptyFilter)
    const [url, init] = fetchDouble.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/buckets')
    expect(JSON.parse(String(init.body))).toEqual(emptyFilter)

    stubFetch(async () => jsonResponse(200, { total: 5 }))
    await getCount(emptyFilter)
    const [countUrl, countInit] = fetchDouble.mock.calls[1] as [string, RequestInit]
    expect(countUrl).toBe('/api/count')
    expect(JSON.parse(String(countInit.body))).toEqual(emptyFilter)
  })

  it('getFolders encodes space and optional parent', async () => {
    const fetchDouble = stubFetch(async () => jsonResponse(200, []))
    await getFolders('personal', 3)
    const [url] = fetchDouble.mock.calls[0] as [string]
    expect(url).toBe('/api/folders?space=personal&parent=3')

    await getFolders('shared')
    const [sharedUrl] = fetchDouble.mock.calls[1] as [string]
    expect(sharedUrl).toBe('/api/folders?space=shared')
  })

  it('getExif hits /api/exif/:id', async () => {
    const fetchDouble = stubFetch(async () => jsonResponse(200, { Model: 'ILCE-7M4' }))
    await getExif(42)
    const [url] = fetchDouble.mock.calls[0] as [string]
    expect(url).toBe('/api/exif/42')
  })

  it('builds thumbnail and original URLs per the gateway surface', () => {
    expect(thumbUrl(42, '42_1699999999', 'sm')).toBe('/api/thumb/42/42_1699999999/sm')
    expect(thumbUrl(42, '42_1699999999', 'xl')).toBe('/api/thumb/42/42_1699999999/xl')
    expect(originalUrl(42)).toBe('/api/original/42')
  })

  it('maps the gateway error envelope to ApiError (code, message, nasCode)', async () => {
    stubFetch(async () => jsonResponse(401, { code: 401, message: '登录已过期，请重新登录', nasCode: 119 }))
    await expect(getFacets('personal')).rejects.toMatchObject({
      status: 401,
      message: '登录已过期，请重新登录',
      nasCode: 119,
    })
  })

  it('keeps a usable message when an error body is not the envelope', async () => {
    stubFetch(async () => jsonResponse(502, 'Bad Gateway'))
    const error = (await getFacets('personal').catch((e: unknown) => e)) as ApiError
    expect(error).toBeInstanceOf(ApiError)
    expect(error.message.length).toBeGreaterThan(0)
    expect(error.message).not.toBe('未知错误')
  })

  it('maps a fetch-level failure (gateway unreachable) to a clean ApiError', async () => {
    stubFetch(async () => {
      throw new TypeError('Failed to fetch')
    })
    const error = (await getFacets('personal').catch((e: unknown) => e)) as ApiError
    expect(error).toBeInstanceOf(ApiError)
    expect(error.status).toBe(0)
    expect(error.message).not.toContain('Failed to fetch')
    expect(error.message).not.toContain('未知错误')
  })

  it('getHealth GETs /health for the login page NAS address display (D17)', async () => {
    const fetchDouble = stubFetch(async () =>
      jsonResponse(200, { ok: true, nasUrl: 'http://192.168.1.10:5001' }),
    )
    await expect(getHealth()).resolves.toEqual({
      ok: true,
      nasUrl: 'http://192.168.1.10:5001',
    })
    const [url] = fetchDouble.mock.calls[0] as [string]
    expect(url).toBe('/health')
  })

  describe('401 placeholder hook (setUnauthorizedHandler)', () => {
    afterEach(() => {
      setUnauthorizedHandler(null)
    })

    it('fires the registered handler on a 401 from a data endpoint, then still rejects with ApiError', async () => {
      stubFetch(async () => jsonResponse(401, { code: 401, message: '登录已过期，请重新登录' }))
      let fired = 0
      setUnauthorizedHandler(() => {
        fired += 1
      })
      const error = (await getFacets('personal').catch((e: unknown) => e)) as ApiError
      expect(error).toBeInstanceOf(ApiError)
      expect(error.status).toBe(401)
      expect(fired).toBe(1)
    })

    it('does NOT fire for a 401 from /api/login (a disabled account renders copy, no session teardown)', async () => {
      stubFetch(async () => jsonResponse(401, { code: 401, message: '这个账号被停用了' }))
      let fired = 0
      setUnauthorizedHandler(() => {
        fired += 1
      })
      const error = (await login({ account: 'a', password: 'b' }).catch((e: unknown) => e)) as ApiError
      expect(error).toBeInstanceOf(ApiError)
      expect(error.status).toBe(401)
      expect(error.message).toBe('这个账号被停用了')
      expect(fired).toBe(0)
    })

    it('does not fire on success responses', async () => {
      stubFetch(async () => jsonResponse(200, { total: 1 }))
      let fired = 0
      setUnauthorizedHandler(() => {
        fired += 1
      })
      await getCount(emptyFilter)
      expect(fired).toBe(0)
    })

    it('no handler registered → 401 still rejects cleanly (null default)', async () => {
      stubFetch(async () => jsonResponse(401, { code: 401, message: '登录已过期，请重新登录' }))
      await expect(getFacets('personal')).rejects.toBeInstanceOf(ApiError)
    })
  })
})
