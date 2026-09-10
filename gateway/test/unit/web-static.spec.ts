import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadConfig } from '../../src/config.js'
import { buildApp } from '../../src/server.js'

function config() {
  return loadConfig({ NAS_URL: 'https://localhost:5001', LOG_LEVEL: 'silent' })
}

describe('web static serving (docker-deploy, architecture §8)', () => {
  it('serves index.html at / and falls back for SPA paths, keeps /api 404 JSON', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'spn-web-'))
    writeFileSync(join(dir, 'index.html'), '<div id="root"></div><script src="/assets/app.js"></script>')
    const app = buildApp(config(), { webDistDir: dir })
    const root = await app.inject({ method: 'GET', url: '/' })
    expect(root.statusCode).toBe(200)
    expect(root.headers['content-type']).toMatch(/html/)
    expect(root.body).toContain('id="root"')

    const spa = await app.inject({ method: 'GET', url: '/folders' })
    expect(spa.statusCode).toBe(200)
    expect(spa.body).toContain('id="root"')

    const api = await app.inject({ method: 'GET', url: '/api/unknown' })
    expect(api.statusCode).toBe(404)
    expect(api.json()).toEqual({ code: 404, message: '接口不存在' })
  })

  it('stays API-only when the dist dir has no index.html', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'spn-web-empty-'))
    const app = buildApp(config(), { webDistDir: dir })
    const res = await app.inject({ method: 'GET', url: '/nope' })
    expect(res.statusCode).toBe(404)
  })
})
