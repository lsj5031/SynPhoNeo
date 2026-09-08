import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { loadConfig } from '../../../src/config.js'
import { DsmClient } from '../../../src/dsm/client.js'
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
})
