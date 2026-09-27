// Production frontend fixture smoke: no credentials or NAS requests.
import { createServer } from 'node:http';
import { readFile, writeFile, mkdtemp, access } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
const root = fileURLToPath(new URL('../../dist', import.meta.url));
await access(join(root, 'index.html')).catch(() => { throw new Error('Build the frontend first: pnpm --filter synphoneo-web build'); });
const output = await mkdtemp(join(tmpdir(), 'synphoneo-smoke-'));
const reportPath = join(output, 'report.json');
const report = { assertions: [], console: [], pageErrors: [], failedRequests: [], unexpectedRequests: [], api: [], thumbnails: [] };
const server = createServer(async (req, res) => {
 try {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  const file = resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
  assert.ok(file.startsWith(root + '/'));
  const body = await readFile(file);
  res.setHeader('Content-Type', file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : file.endsWith('.svg') ? 'image/svg+xml' : 'text/html');
  res.end(body);
 } catch { res.writeHead(404); res.end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
report.origin = origin;
let browser;
const check = (name, value = true) => { assert.ok(value, name); report.assertions.push(name); console.log('PASS', name); };
try {
 browser = await chromium.launch({ headless: true, ...(process.env.E2E_CHROME_PATH ? { executablePath: process.env.E2E_CHROME_PATH } : { channel: 'chrome' }) });
 const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
 await context.addInitScript(() => { localStorage.clear(); localStorage.setItem('synphoneo.session', '1'); localStorage.setItem('synphoneo.account', 'fixture-smoke'); });
 const page = await context.newPage();
 page.on('console', message => { if (message.type() === 'error' || message.type() === 'warning') report.console.push({ type: message.type(), text: message.text() }); });
 page.on('pageerror', error => report.pageErrors.push(error.message));
 page.on('requestfailed', request => report.failedRequests.push({ url: request.url(), error: request.failure()?.errorText }));
 const asset = (id, folder = false) => ({ id: id + (folder ? 10000 : 0), filename: `fixture-${id + (folder ? 10000 : 0)}.jpg`, type: 'photo', takenAt: 1780000000 - id, folderId: 1, cacheKey: `${id}_fixture`, thumb: { sm: true, m: true, xl: true }, width: 1200, height: 800 });
 await context.route('**/*', async route => {
  const request = route.request(), url = new URL(request.url());
  if (url.origin !== origin) { report.unexpectedRequests.push(request.url()); return route.abort(); }
  if (!url.pathname.startsWith('/api/') && url.pathname !== '/health') return route.continue();
  const input = request.postDataJSON() ?? {};
  report.api.push({ path: url.pathname, query: url.search, method: request.method(), input });
  let dto;
  if (url.pathname === '/api/buckets') dto = [{ year: 2026, month: 5, count: 800 }];
  else if (url.pathname === '/api/items') dto = { offset: input.offset, items: Array.from({ length: Math.min(input.limit, (input.folderId ? 80 : 800) - input.offset) }, (_, i) => asset(input.offset + i, !!input.folderId)) };
  else if (url.pathname === '/api/facets') dto = { person: [], camera: [], lens: [], tag: [], hasRating: false };
  else if (url.pathname === '/api/count') dto = { total: 80 };
  else if (url.pathname === '/api/folders') dto = (!url.searchParams.has('parent') || url.searchParams.get('parent') === '0') ? [{ id: 1, name: 'Fixture Folder', parentId: null }] : [];
  else if (url.pathname.startsWith('/api/exif/')) dto = { Model: 'Fixture Camera', LensModel: 'Fixture Lens' };
  else if (url.pathname.startsWith('/api/thumb/')) {
   report.thumbnails.push(url.pathname);
   return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800"><rect width="1200" height="800" fill="#385c78"/></svg>' });
  } else { report.unexpectedRequests.push(request.url()); return route.abort(); }
  return route.fulfill({ json: dto });
 });
 await page.goto(origin);
 await expect(page.locator('.timeline-pane .grid-cell img').first()).toBeVisible();
 await expect.poll(() => page.locator('.timeline-pane .grid-cell img').evaluateAll(images => images.every(image => image.complete && image.naturalWidth > 0))).toBe(true);
 check('boot decoded visible fixture thumbnails');
 check('folder API remains lazy before activation', !report.api.some(row => row.path === '/api/folders' || row.path === '/api/count'));
 const visibleIds = () => page.locator('.timeline-pane .grid-cell[data-asset-id]').evaluateAll(cells => cells.filter(cell => { const r = cell.getBoundingClientRect(); return r.bottom > 100 && r.top < 800; }).map(cell => cell.dataset.assetId));
 const before = await visibleIds();
 await page.locator('.timeline-pane').evaluate(element => { element.scrollTop = 9000; });
 await expect.poll(() => page.locator('.timeline-pane').evaluate(element => element.scrollTop)).toBeGreaterThan(8000);
 await expect.poll(async () => (await visibleIds()).some(id => Number(id) > 200)).toBe(true);
 const after = await visibleIds();
 check('actual timeline scroll displaced viewport and changed visible IDs', before.join() !== after.join());
 report.scroll = { before, after, scrollTop: await page.locator('.timeline-pane').evaluate(element => element.scrollTop) };
 await page.goto(origin);
 await expect(page.locator('.timeline-pane [data-asset-id="0"]')).toBeVisible();
 await page.locator('.timeline-pane [data-asset-id="0"]').click();
 await expect(page.locator('.lightbox-img-xl')).toBeVisible();
 await expect(page.locator('.lightbox-img-xl')).toHaveAttribute('src', /\/0\/.*\/xl/);
 check('initial lightbox XL decoded and visible', await page.locator('.lightbox-img-xl').evaluate(image => image.complete && image.naturalWidth > 0 && image.fetchPriority === 'high'));
 await page.keyboard.press('ArrowRight');
 await expect(page.locator('.lightbox-img-xl')).toHaveAttribute('src', /\/1\/.*\/xl/);
 await expect(page.locator('.lightbox-img-xl')).toBeVisible();
 check('next image XL displayed');
 await page.keyboard.press('ArrowLeft');
 await expect(page.locator('.lightbox-img-xl')).toHaveAttribute('src', /\/0\/.*\/xl/);
 await expect(page.locator('.lightbox-img-xl')).toBeVisible();
 check('cached backward XL displayed');
 const page200Before = report.api.filter(row => row.path === '/api/items' && row.input.offset === 200).length;
 const xlBefore = report.thumbnails.filter(path => path.endsWith('/xl')).length;
 await page.evaluate(() => { for (let i = 0; i < 198; i++) window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', repeat: true, bubbles: true })); });
 await expect(page.locator('.lightbox-img-xl')).toHaveAttribute('src', /\/198\/.*\/xl/);
 await expect(page.locator('.lightbox-img-xl')).toBeVisible();
 await expect.poll(() => report.api.filter(row => row.path === '/api/items' && row.input.offset === 200).length).toBe(page200Before + 1);
 check('idle page edge prefetched metadata offset 200 exactly once');
 const xlAfter = report.thumbnails.filter(path => path.endsWith('/xl')).length;
 check('198 rapid repeat events bounded XL work', xlAfter - xlBefore <= 6);
 report.rapidRepeat = { events: 198, xlRequests: xlAfter - xlBefore };
 await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight');
 await expect(page.locator('.lightbox-img-xl')).toHaveAttribute('src', /\/200\/.*\/xl/);
 await expect(page.locator('.lightbox-img-xl')).toBeVisible();
 check('lightbox crossed page boundary to item 200', report.api.filter(row => row.path === '/api/items' && row.input.offset === 200).length === page200Before + 1);
 await page.screenshot({ path: join(output, 'lightbox.png') });
 await page.keyboard.press('Escape');
 await expect(page.locator('.lightbox')).toHaveCount(0);
 check('Escape closes lightbox');
 await page.getByRole('group', { name: '视图切换' }).getByRole('button', { name: '文件夹' }).click();
 await expect(page.locator('.folder-tree-label[data-folder-id="1"]')).toBeVisible();
 check('folder tree fetched on first activation', report.api.filter(row => row.path === '/api/folders' && !row.query.includes('parent=')).length === 1);
 await page.locator('.folder-tree-label[data-folder-id="1"]').click();
 await expect(page.locator('.folder-grid-pane [data-asset-id="10000"] img')).toBeVisible();
 await expect.poll(() => page.locator('.folder-grid-pane [data-asset-id="10000"] img').evaluate(image => image.complete && image.naturalWidth > 0)).toBe(true);
 check('selected folder renders decoded folder-scoped assets', report.api.some(row => row.path === '/api/items' && row.input.folderId === 1));
 await page.getByRole('group', { name: '视图切换' }).getByRole('button', { name: '时间线' }).click();
 await expect(page.locator('.timeline-pane [data-asset-id="0"]')).toBeVisible();
 check('timeline retained and restored after folder switch');
 check('zero browser page errors', report.pageErrors.length === 0);
 check('zero browser console errors/warnings', report.console.length === 0);
 check('zero external or unexpected API calls', report.unexpectedRequests.length === 0);
 check('no login or logout calls', !report.api.some(row => /login|logout/.test(row.path)));
 check('zero failed requests', report.failedRequests.length === 0);
 report.result = 'PASS';
} catch (error) { report.result = 'FAIL'; report.error = error.stack; console.error(error); process.exitCode = 1; }
finally {
 await browser?.close();
 await new Promise(resolve => server.close(resolve));
 report.serverClosed = true;
 await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n');
 console.log(JSON.stringify({ result: report.result, assertions: report.assertions.length, origin, serverClosed: true, report: reportPath, errors: report.pageErrors, console: report.console }, null, 2));
}
