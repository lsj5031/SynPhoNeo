import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  invalidateCacheNamespace,
  getBuckets,
  getCount,
  getExif,
  getFacets,
  getFolders,
  getHealth,
  getItems,
  login,
  logout,
  notifyReloginSuccess,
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
  invalidateCacheNamespace()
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

/** Releases the relogin gate and lets parked promises settle. */
async function actNotify(): Promise<void> {
  await Promise.resolve()
  notifyReloginSuccess()
  await Promise.resolve()
  await Promise.resolve()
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
      login({ account: 'SynPhoNeo', password: 'pw', otp: '123456', remember: true }),
    ).resolves.toBeUndefined()
    expect(fetchDouble).toHaveBeenCalledTimes(1)
    const [url, init] = fetchDouble.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/login')
    expect(init.method).toBe('POST')
    expect(JSON.parse(String(init.body))).toEqual({
      account: 'SynPhoNeo',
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
    const controller = new AbortController()
    await getExif(43, 'shared', controller.signal)
    const [sharedUrl, init] = fetchDouble.mock.calls[1] as [string, RequestInit]
    expect(sharedUrl).toBe('/api/exif/43?space=shared')
    expect(init.signal).toBe(controller.signal)
  })

  it('builds thumbnail and original URLs per the gateway surface', () => {
    expect(thumbUrl(42, '42_1699999999', 'sm')).toBe('/api/thumb/42/42_1699999999/sm?v=2')
    expect(thumbUrl(42, '42_1699999999', 'xl')).toBe('/api/thumb/42/42_1699999999/xl?v=2')
    expect(originalUrl(42)).toBe('/api/original/42')
  })

  it('stamps the session cache namespace onto thumb URLs so browser caches stay per-account (audit issue 2)', () => {
    document.cookie = 'spn_cns=NS-abc'
    invalidateCacheNamespace()
    try {
      expect(thumbUrl(42, '42_1699999999', 'sm')).toBe('/api/thumb/42/42_1699999999/sm?v=2&ns=NS-abc')
    } finally {
      document.cookie = 'spn_cns=; Max-Age=0'
      invalidateCacheNamespace()
    }
    // Before login / after logout the parameter is simply omitted.
    expect(thumbUrl(42, '42_1699999999', 'sm')).toBe('/api/thumb/42/42_1699999999/sm?v=2')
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

  describe('401 → inline re-login re-issue (web-session-expiry, PRD §5.1 D4)', () => {
    afterEach(() => {
      setUnauthorizedHandler(null)
      // Flush any relogin gate left open by a test so later suites start clean.
      notifyReloginSuccess()
    })

    it('parks a 401’d data request, fires the handler once, then re-fires the SAME request after notifyReloginSuccess (VAL-AUTH-013)', async () => {
      const fetchDouble = stubFetch()
      fetchDouble
        .mockImplementationOnce(async () => jsonResponse(401, { code: 401, message: '登录已过期，请重新登录', nasCode: 119 }))
        .mockImplementationOnce(async () => jsonResponse(200, { offset: 200, items: [{ id: 1 }] }))
      let fired = 0
      setUnauthorizedHandler(() => {
        fired += 1
      })

      let settled: { ok: boolean; value?: unknown; error?: unknown } = { ok: false }
      const pending = getItems(emptyFilter, 200, 200).then(
        (value) => (settled = { ok: true, value }),
        (error: unknown) => (settled = { ok: false, error }),
      )
      // The failed request parks (does not reject) while the dialog flow runs.
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(fired).toBe(1)
      expect(settled.ok).toBe(false)

      await actNotify()
      await pending
      expect(settled.ok).toBe(true)
      expect((settled.value as { items: unknown[] }).items).toEqual([{ id: 1 }])
      expect(fired).toBe(1) // handler fired exactly once for the one 401
      // Exactly TWO transport calls: the failed one + the identical re-issue.
      expect(fetchDouble).toHaveBeenCalledTimes(2)
      const [url1, init1] = fetchDouble.mock.calls[0] as [string, RequestInit]
      const [url2, init2] = fetchDouble.mock.calls[1] as [string, RequestInit]
      expect(url1).toBe('/api/items')
      expect(url2).toBe('/api/items')
      expect(init1.body).toBe(init2.body) // identical Filter + offset + limit
      // D4: no automatic login POST — only the user's dialog submit logs in.
      for (const call of fetchDouble.mock.calls) {
        expect(call[0]).not.toBe('/api/login')
      }
    })

    it('re-fires exactly once even when the re-fired request 401s again — no loop (VAL-AUTH-013)', async () => {
      const fetchDouble = stubFetch(async () =>
        jsonResponse(401, { code: 401, message: '登录已过期，请重新登录' }),
      )
      let fired = 0
      setUnauthorizedHandler(() => {
        fired += 1
      })

      const pending = getFacets('personal')
      await Promise.resolve()
      await actNotify()
      await expect(pending).rejects.toMatchObject({ status: 401 })
      expect(fetchDouble).toHaveBeenCalledTimes(2) // original + one re-issue
      expect(fired).toBe(2) // the second 401 re-opens the dialog (handler fires again)
    })

    it('parks concurrent 401’d requests on one gate; a single notify re-fires all of them', async () => {
      const fetchDouble = stubFetch()
      fetchDouble
        .mockImplementationOnce(async () => jsonResponse(401, { code: 401, message: '登录已过期，请重新登录' }))
        .mockImplementationOnce(async () => jsonResponse(401, { code: 401, message: '登录已过期，请重新登录' }))
        .mockImplementationOnce(async () => jsonResponse(200, { total: 11 }))
        .mockImplementationOnce(async () => jsonResponse(200, { total: 12 }))
      setUnauthorizedHandler(() => {})

      const first = getCount(emptyFilter)
      const second = getCount(emptyFilter)
      await Promise.resolve()
      await actNotify()
      await expect(first).resolves.toEqual({ total: 11 })
      await expect(second).resolves.toEqual({ total: 12 })
      expect(fetchDouble).toHaveBeenCalledTimes(4)
    })

    it('rejects an aborted parked request with AbortError and never re-fires', async () => {
      const fetchDouble = stubFetch(async () =>
        jsonResponse(401, { code: 401, message: '登录已过期，请重新登录' }),
      )
      setUnauthorizedHandler(() => {})
      const controller = new AbortController()

      const pending = getBuckets(emptyFilter, controller.signal)
      await Promise.resolve()
      controller.abort()
      await actNotify()
      await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
      expect(fetchDouble).toHaveBeenCalledTimes(1) // no re-issue after abort
    })

    it('does NOT park when no handler is registered (headless/test fallback)', async () => {
      stubFetch(async () => jsonResponse(401, { code: 401, message: '登录已过期，请重新登录' }))
      await expect(getFacets('personal')).rejects.toMatchObject({ status: 401 })
    })

    it('a notify with no parked requests is a no-op', async () => {
      expect(() => notifyReloginSuccess()).not.toThrow()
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

it('preserves transport AbortError and forwards count cancellation', async () => {
  const controller = new AbortController()
  const transport = stubFetch(async () => { throw new DOMException('Aborted', 'AbortError') })
  await expect(getCount(emptyFilter, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
  expect(transport.mock.calls[0][1].signal).toBe(controller.signal)
})

it('aborts a parked count promptly without waiting for re-login or disturbing its peer', async () => {
  stubFetch(async () => jsonResponse(401, { message: 'expired' }))
  setUnauthorizedHandler(() => {})
  const controller = new AbortController()
  const request = getCount(emptyFilter, controller.signal)
  const rejected = expect(request).rejects.toMatchObject({ name: 'AbortError' })
  await new Promise((resolve) => setTimeout(resolve, 0))
  controller.abort()
  await rejected
  expect(fetchMock).toHaveBeenCalledTimes(1)
  setUnauthorizedHandler(null)
  notifyReloginSuccess()
})

it('reads the thumbnail namespace once until login, re-login, or logout invalidates it', async () => {
  invalidateCacheNamespace()
  const cookie = vi.spyOn(document, 'cookie', 'get').mockReturnValue('spn_cns=first')
  thumbUrl(1, 'a', 'sm')
  thumbUrl(2, 'b', 'm')
  expect(cookie).toHaveBeenCalledTimes(1)
  cookie.mockReturnValue('spn_cns=second')
  stubFetch(async () => new Response(null, { status: 204 }))
  await login({ account: 'test', password: 'test' })
  expect(thumbUrl(1, 'a', 'sm')).toContain('ns=second')
  cookie.mockReturnValue('spn_cns=third')
  notifyReloginSuccess()
  expect(thumbUrl(1, 'a', 'sm')).toContain('ns=third')
  cookie.mockReturnValue('')
  await logout()
  expect(thumbUrl(1, 'a', 'sm')).not.toContain('ns=')
  cookie.mockRestore()
})
