// Local fixture comparison; no NAS access. Build both revisions first.
// node web/test/performance/recent-queries.mjs BASE_DIST CURRENT_DIST [REPORT.json]
import { createServer } from 'node:http'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve, extname } from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'

const [baseline, current, output = '/tmp/synphoneo-query-comparison.json'] = process.argv.slice(2)
if (!baseline || !current) throw new Error('Expected baseline and current production dist directories')
const delayMs = 250
const repetitions = 30
const report = { kind: 'local intercepted DTO fixtures, not NAS performance', delayMs, repetitions, runs: [] }
const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  for (const [label, directory] of [['baseline', baseline], ['current', current]]) {
    const root = resolve(directory)
    const server = createServer(async (req, res) => {
      try {
        const path = new URL(req.url, 'http://localhost').pathname
        const file = resolve(root, `.${path === '/' ? '/index.html' : path}`)
        assert.ok(file.startsWith(`${root}/`))
        res.setHeader('content-type', ({ '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' })[extname(file)] ?? 'text/html')
        res.end(await readFile(file))
      } catch { res.writeHead(404); res.end() }
    })
    await new Promise(done => server.listen(0, '127.0.0.1', done))
    const origin = `http://127.0.0.1:${server.address().port}`
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' })
    const errors = []
    const calls = []
    const samples = []
    try {
      await context.addInitScript(() => {
        localStorage.setItem('synphoneo.session', '1')
        localStorage.setItem('synphoneo.account', 'fixture')
      })
      await context.route('**/*', async route => {
        const request = route.request()
        const url = new URL(request.url())
        if (url.origin !== origin) { errors.push('external request'); return route.abort() }
        if (!url.pathname.startsWith('/api/')) return route.continue()
        const input = request.postDataJSON() ?? {}
        const path = url.pathname
        let dto
        if (['/api/buckets', '/api/items', '/api/count'].includes(path)) {
          calls.push(path)
          await new Promise(done => setTimeout(done, delayMs))
        }
        if (path === '/api/buckets') dto = [{ year: 2026, month: 1, count: 200 }]
        else if (path === '/api/count') dto = { total: 200 }
        else if (path === '/api/items') dto = { offset: input.offset, items: Array.from({ length: Math.max(0, 200 - input.offset) }, (_, i) => {
          const id = (input.q ? 1000 : input.folderId ? input.folderId * 10000 : 0) + input.offset + i
          return { id, filename: `${id}.jpg`, type: 'photo', takenAt: 1760000000 - i, folderId: input.folderId ?? 1,
            cacheKey: `${id}_fixture`, thumb: { sm: true, m: true, xl: true } }
        }) }
        else if (path === '/api/facets') dto = { person: [], camera: [], lens: [], tag: [], hasRating: false }
        else if (path === '/api/folders') dto = [{ id: 1, name: 'One', parentId: null }, { id: 2, name: 'Two', parentId: null }]
        else if (path.startsWith('/api/thumb/')) return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="blue"/></svg>' })
        else { errors.push(`unexpected ${path}`); return route.abort() }
        return route.fulfill({ json: dto })
      })
      const page = await context.newPage()
      page.on('pageerror', error => errors.push(error.message))
      page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
      await page.goto(origin)
      const ready = async (id, pane = '.timeline-pane') => {
        await page.waitForFunction(({ id, pane }) => {
          const image = document.querySelector(`${pane} [data-asset-id="${id}"] img`)
          return image?.complete && image.naturalWidth > 0
        }, { id, pane }, { polling: 'raf' })
        await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))
      }
      await ready(0)
      for (let i = 0; i < repetitions; i++) {
        await page.locator('#keyword-box').fill('holiday')
        await page.locator('#keyword-box').press('Enter')
        await ready(1000)
        await page.locator('#keyword-box').fill('')
        const before = calls.length
        // Timestamp immediately before the real Enter action; completion is
        // decoded expected content plus a paint opportunity, not network end.
        const start = await page.evaluate(() => performance.now())
        await page.locator('#keyword-box').press('Enter')
        await ready(0)
        samples.push({ ms: await page.evaluate(() => performance.now()) - start, metadataRequests: calls.length - before })
      }
      await page.getByRole('group', { name: '视图切换' }).getByRole('button', { name: '文件夹' }).click()
      const folder = id => page.locator(`.folder-tree-label[data-folder-id="${id}"]`)
      await folder(1).click()
      await ready(10000, '.folder-grid-pane')
      await folder(2).click()
      await ready(20000, '.folder-grid-pane')
      const beforeFolderReturn = calls.length
      await folder(1).click()
      await ready(10000, '.folder-grid-pane')
      const folderReturnRequests = calls.length - beforeFolderReturn
      const sorted = samples.map(row => row.ms).sort((a, b) => a - b)
      const run = { label, samples, p50Ms: sorted[Math.ceil(repetitions * .5) - 1], p95Ms: sorted[Math.ceil(repetitions * .95) - 1],
        returnMetadataRequests: samples.reduce((sum, row) => sum + row.metadataRequests, 0), folderReturnRequests, errors }
      report.runs.push(run)
      assert.deepEqual(errors, [])
      assert.equal(run.returnMetadataRequests, label === 'current' ? 0 : repetitions * 2)
      assert.equal(folderReturnRequests, label === 'current' ? 0 : 2)
      console.log(JSON.stringify({ ...run, samples: `${samples.length} raw samples in report` }))
    } finally {
      await context.close()
      await new Promise(done => server.close(done))
    }
  }
  report.result = 'passed'
} catch (error) {
  report.result = 'failed'
  report.error = String(error.stack)
  process.exitCode = 1
} finally {
  await browser.close()
  await writeFile(output, JSON.stringify(report, null, 2) + '\n')
  console.log(`Comparison ${report.result}: ${output}`)
}
