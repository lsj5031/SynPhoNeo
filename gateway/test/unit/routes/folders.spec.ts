import { readFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { describe, expect, it, vi } from 'vitest'
import { loadConfig } from '../../../src/config.js'
import { DsmClient } from '../../../src/dsm/client.js'
import { NasApiError } from '../../../src/errors.js'
import { buildApp } from '../../../src/server.js'
import { SESSION_COOKIE } from '../../../src/sessions.js'
import { createTransportDouble, silentLogger, type TransportDouble } from '../helpers/fakeDsm.js'

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(`test/fixtures/${name}`, 'utf8')) as unknown

const rootFixture = fixture('folder-list.json')
const childrenFixture = fixture('folder-list-children.json')

function callsOf(double: TransportDouble): Array<{ api: string; method: string; body: Record<string, string> }> {
  return double.calls.map((req) => {
    const body = double.bodyOf(req)
    return { api: body.api ?? '', method: body.method ?? '', body }
  })
}

function appWith(steps: Parameters<TransportDouble['enqueue']> = []) {
  const double = createTransportDouble()
  double.enqueue(...steps)
  double.setDefault({ success: true, data: { list: [] } })
  const config = loadConfig({ NAS_URL: 'https://nas.test:5001' })
  const dsm = new DsmClient({ config, logger: silentLogger, transport: double.transport })
  const app = buildApp(config, { dsm })
  const cookie = app.sessions.createSession({ sid: 'SID-FOLDERS' })
  const inject = (url: string) =>
    app.inject({ method: 'GET', url, headers: { cookie: `${SESSION_COOKIE}=${cookie}` } })
  return { app, double, inject }
}

describe('GET /api/folders (API_MAP §4.6)', () => {
  it('root listing (parent absent → 0) maps leaf names + null parent', async () => {
    const { inject, double } = appWith([{ kind: 'json', envelope: { success: true, data: rootFixture } }])
    const res = await inject('/api/folders')
    expect(res.statusCode).toBe(200)
    const nodes = res.json() as Array<{ id: number; name: string; parentId: number | null }>
    expect(nodes.length).toBe(11)
    expect(nodes[0]).toEqual({ id: 10370, name: '2017', parentId: null })
    const call = callsOf(double)[0]
    expect(call?.api).toBe('SYNO.Foto.Browse.Folder')
    expect(call?.method).toBe('list')
    expect(call?.body.id).toBe('0')
  })

  it('parent=10344 requests the children listing and stamps parentId', async () => {
    const { inject } = appWith([{ kind: 'json', envelope: { success: true, data: childrenFixture } }])
    const res = await inject('/api/folders?parent=10344')
    const nodes = res.json() as Array<{ parentId: number | null }>
    expect(nodes.length).toBe(12)
    expect(nodes.every((n) => n.parentId === 10344)).toBe(true)
  })

  it('malformed parent → 400 with ZERO NAS calls (VAL-GW-029 style)', async () => {
    const { inject, double } = appWith()
    for (const parent of ['abc', '-1', '1.5']) {
      const res = await inject(`/api/folders?parent=${parent}`)
      expect(res.statusCode, parent).toBe(400)
    }
    expect(double.calls.length).toBe(0)
  })

  it('nonexistent parent (NAS 642) → mapped 404 envelope', async () => {
    const { inject } = appWith([{ kind: 'json', envelope: { success: false, error: { code: 642 } } }])
    const res = await inject('/api/folders?parent=999999999')
    expect(res.statusCode).toBe(404)
    expect(res.json()).toMatchObject({ code: 404, message: '文件夹不存在' })
  })

  it('space=shared → FotoTeam prefix; 801 → 200 + [] (VAL-GW-011 unit leg)', async () => {
    const { inject, double } = appWith([{ kind: 'json', envelope: { success: false, error: { code: 801 } } }])
    const res = await inject('/api/folders?space=shared')
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual([])
    expect(callsOf(double)[0]?.api).toBe('SYNO.FotoTeam.Browse.Folder')
  })

  it.each([1000, 1001, 2103])('enumerates %i rows through EOF for facets and child folders', async count => {
    const rows = Array.from({ length: count }, (_, id) => ({ id: id + 1, name: `/year/child-${id}` }))
    const { app, inject } = appWith()
    const calls: Array<{ api: string; id: unknown; offset: unknown; limit: unknown; sid: unknown }> = []
    vi.spyOn(app.dsm, 'call').mockImplementation(async (api, _method, params = {}, options) => {
      if (api.endsWith('Search.Filter')) return { rating: [1] }
      calls.push({ api, ...params, sid: options?.sid } as typeof calls[number])
      const offset = Number(params.offset)
      return { list: rows.slice(offset, offset + Number(params.limit)) }
    })
    for (const [url, parent] of [['/api/folders?parent=53', 53], ['/api/facets', 0]] as const) {
      const space = count === 1001 ? 'shared' : 'personal'
      const res = await inject(`${url}${url.includes('?') ? '&' : '?'}space=${space}`)
      expect(res.statusCode).toBe(200)
      const mapped = url.startsWith('/api/facets')
        ? (res.json() as { folder: unknown[] }).folder : res.json() as unknown[]
      expect(mapped).toHaveLength(count)
      expect(mapped[count - 1]).toEqual(parent === 0
        ? { id: count, name: `year/child-${count - 1}` }
        : { id: count, name: `child-${count - 1}`, parentId: 53 })
      expect(calls.map(call => call.offset)).toEqual(count === 1000 ? [0, 1000]
        : count === 1001 ? [0, 1000, 1001] : [0, 1000, 2000, 2103])
      expect(calls.every(call => call.id === parent && call.limit === 1000 && call.sid === 'SID-FOLDERS')).toBe(true)
      expect(calls.every(call => call.api === `SYNO.${space === 'shared' ? 'FotoTeam' : 'Foto'}.Browse.Folder`)).toBe(true)
      calls.length = 0
    }
  })

  it('continues short pages and advances by raw rows before mapping', async () => {
    const { inject, double } = appWith([
      { kind: 'json', envelope: { success: true, data: { list: [{ id: 1, name: '/one' }, { id: 2 }] } } },
      { kind: 'json', envelope: { success: true, data: { list: [{ id: 3, name: '/three' }] } } },
    ])
    const res = await inject('/api/folders')
    expect(res.json()).toEqual([{ id: 1, name: 'one', parentId: null }, { id: 3, name: 'three', parentId: null }])
    expect(callsOf(double).map(call => call.body.offset)).toEqual(['0', '2', '3'])
  })

  it.each(['/api/folders', '/api/facets'])('late shared 801 discards partial %s results; personal 801 remains an error', async url => {
    const { app, inject } = appWith()
    vi.spyOn(app.dsm, 'call').mockImplementation(async (api, _method, params = {}) => {
      if (api.endsWith('Search.Filter')) return { rating: [1] }
      if (params.offset === 0) return { list: [{ id: 1, name: '/one' }] }
      throw new NasApiError(api, 'list', 801)
    })
    const shared = await inject(`${url}?space=shared`)
    expect(shared.statusCode).toBe(200)
    expect(shared.json()).toEqual(url === '/api/folders' ? []
      : { person: [], camera: [], lens: [], tag: [], folder: [], hasRating: false })
    expect((await inject(url)).statusCode).toBe(502)
  })

  it.each(['/api/folders', '/api/facets'])('disconnecting %s aborts the later page and starts no further pages', async url => {
    let upstream!: AbortSignal
    let started!: () => void
    let stopped!: () => void
    const start = new Promise<void>(resolve => { started = resolve })
    const stop = new Promise<void>(resolve => { stopped = resolve })
    const offsets: string[] = []
    const app = buildApp(loadConfig({ NAS_URL: 'https://unused.test', LOG_LEVEL: 'silent' }), {
      dsmTransport: async request => {
        const body = new URLSearchParams(request.body)
        if (body.get('api')?.endsWith('Search.Filter')) {
          return { statusCode: 200, body: Buffer.from('{"success":true,"data":{}}') }
        }
        offsets.push(body.get('offset') ?? '')
        if (body.get('offset') === '0') {
          return { statusCode: 200, body: Buffer.from('{"success":true,"data":{"list":[{"id":1,"name":"/one"}]}}') }
        }
        upstream = request.signal
        started()
        return new Promise((_resolve, reject) => {
          upstream.addEventListener('abort', () => { stopped(); reject(upstream.reason) }, { once: true })
        })
      },
    })
    const cookie = app.sessions.createSession({ sid: 'CANCEL-SID' })
    const origin = await app.listen({ host: '127.0.0.1', port: 0 })
    const request = httpRequest(`${origin}${url}`, { headers: { cookie: `${SESSION_COOKIE}=${cookie}` } })
    request.on('error', () => {})
    request.end()
    try {
      await start
      request.destroy()
      await stop
      await new Promise(resolve => setImmediate(resolve))
      expect(upstream.aborted).toBe(true)
      expect(offsets).toEqual(['0', '1'])
      expect(app.dsm.semaphores.list.inFlight).toBe(0)
    } finally {
      request.destroy()
      await app.close()
    }
  })
})
