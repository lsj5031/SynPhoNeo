import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { gzipSync, gunzipSync } from 'node:zlib'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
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


it('serves available gzip hashed assets immutably while HTML must revalidate', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'spn-web-compressed-'))
  mkdirSync(join(dir, 'assets'))
  writeFileSync(join(dir, 'index.html'), '<main>app</main>')
  const script = 'console.log("production")'
  writeFileSync(join(dir, 'assets/app-1234abcd.js'), script)
  writeFileSync(join(dir, 'assets/app-1234abcd.js.gz'), gzipSync(script))
  const app = buildApp(config(), { webDistDir: dir })
  try {
    const asset = await app.inject({ url: '/assets/app-1234abcd.js', headers: { 'accept-encoding': 'gzip' } })
    expect(asset.headers['content-encoding']).toBe('gzip')
    expect(asset.headers['cache-control']).toBe('public, max-age=31536000, immutable')
    expect(gunzipSync(asset.rawPayload).toString()).toBe(script)
    expect((await app.inject('/')).headers['cache-control']).toBe('no-cache')
    expect((await app.inject('/folders')).headers['cache-control']).toBe('no-cache')
  } finally { await app.close() }
})


it('serves a relative WEB_DIST_DIR resolved from the working directory', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'spn-web-relative-'))
  writeFileSync(join(dir, 'index.html'), '<main>relative build</main>')
  const app = buildApp(config(), { webDistDir: relative(process.cwd(), dir) })
  try {
    const response = await app.inject('/')
    expect(response.statusCode).toBe(200)
    expect(response.body).toContain('relative build')
  } finally { await app.close(); rmSync(dir, { recursive: true }) }
})

it('warns for an explicitly missing index while retaining API-only behavior', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'spn-web-missing-'))
  const lines: string[] = []
  const app = buildApp(loadConfig({ NAS_URL: 'http://localhost:9', LOG_LEVEL: 'warn' }), {
    webDistDir: dir,
    logStream: { write: (line: string) => { lines.push(line) } },
  })
  try {
    expect((await app.inject('/')).statusCode).toBe(404)
    expect(lines.map(line => JSON.parse(line))).toContainEqual(expect.objectContaining({
      event: 'web.static.missing', webDist: dir,
    }))
  } finally { await app.close(); rmSync(dir, { recursive: true }) }
})
