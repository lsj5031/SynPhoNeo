// Built-app fixture checks. Requires the existing system Chrome and ffmpeg.
// pnpm --filter synphoneo-web build && node web/test/performance/lightbox-lifecycle.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile, writeFile, mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, expect } from '@playwright/test';

const root = fileURLToPath(new URL('../../dist', import.meta.url));
const scratch = await mkdtemp(join(tmpdir(), 'synphoneo-lightbox-'));
const output = resolve(process.env.LIGHTBOX_ARTIFACT_DIR ?? join(scratch, 'artifacts'));
await mkdir(output, { recursive: true });
execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=15', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100', '-t', '12', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', join(scratch, 'video.mp4')]);
const videoBytes = await readFile(join(scratch, 'video.mp4'));
const report = { result: 'INCOMPLETE', assertions: [], pageErrors: [], api: [], focus: [], visibilityMethod: 'Synthetic visibilitychange in foreground Chrome; actual HTMLVideoElement playback checked' };
const check = name => { report.assertions.push(name); console.log('PASS', name); };
const server = createServer(async (req, res) => {
  try {
    const path = new URL(req.url, 'http://localhost').pathname;
    const file = resolve(root, '.' + (path === '/' ? '/index.html' : path));
    assert.ok(file.startsWith(root + '/'));
    res.setHeader('Content-Type', file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html');
    res.end(await readFile(file));
  } catch { res.writeHead(404); res.end(); }
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${server.address().port}`;
let browser;
let expired = false, loggedIn = false, delayedPages = false;
try {
  browser = await chromium.launch({ headless: true, channel: 'chrome' });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
  await context.addInitScript(() => {
    localStorage.clear();
    localStorage.setItem('synphoneo.session', '1');
    localStorage.setItem('synphoneo.account', 'lightbox-fixture');
    window.fixtureHidden = false;
    Object.defineProperty(document, 'hidden', { get: () => window.fixtureHidden });
    Object.defineProperty(document, 'visibilityState', { get: () => window.fixtureHidden ? 'hidden' : 'visible' });
  });
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    assert.equal(url.origin, origin);
    if (!url.pathname.startsWith('/api/') && url.pathname !== '/health') return route.continue();
    const input = route.request().postDataJSON() ?? {};
    report.api.push({ path: url.pathname, input, at: Date.now() });
    let json;
    if (url.pathname === '/api/buckets') json = [{ year: 2026, month: 9, count: 2000 }];
    else if (url.pathname === '/api/items') {
      if (delayedPages && input.offset > 0) await new Promise(done => setTimeout(done, 1000));
      json = { offset: input.offset, items: Array.from({ length: Math.min(input.limit, 2000 - input.offset) }, (_, i) => {
        const id = input.offset + i;
        return { id, filename: id === 1 ? 'fixture-video.mp4' : `photo-${id}.jpg`, type: id === 1 ? 'video' : 'photo', takenAt: 1780000000 - id, folderId: 1, cacheKey: `${id}_fixture`, thumb: { sm: true, m: true, xl: true }, width: 640, height: 360 };
      }) };
    } else if (url.pathname === '/api/facets') json = { person: [], camera: [], lens: [], tag: [], hasRating: false };
    else if (url.pathname.startsWith('/api/exif/')) {
      if (expired && !loggedIn) return route.fulfill({ status: 401, json: { message: 'expired fixture' } });
      json = { Model: 'Fixture Camera' };
    } else if (url.pathname === '/health') json = { ok: true, nasUrl: 'https://fixture.invalid' };
    else if (url.pathname === '/api/login') { loggedIn = true; return route.fulfill({ status: 204 }); }
    else if (url.pathname.startsWith('/api/video/')) {
      const range = route.request().headers().range?.match(/^bytes=(\d+)-(\d*)$/);
      const start = range ? Number(range[1]) : 0;
      const end = range?.[2] ? Number(range[2]) : videoBytes.length - 1;
      return route.fulfill({ status: range ? 206 : 200, contentType: 'video/mp4', headers: { 'Accept-Ranges': 'bytes', ...(range ? { 'Content-Range': `bytes ${start}-${end}/${videoBytes.length}` } : {}) }, body: videoBytes.subarray(start, end + 1) });
    }
    else if (url.pathname.startsWith('/api/thumb/')) return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#385c78"/></svg>' });
    else throw new Error(`Unexpected fixture API: ${url.pathname}`);
    try { await route.fulfill({ json }); } catch { /* A released consumer may cancel this delayed fixture. */ }
  });
  const page = await context.newPage();
  page.on('pageerror', error => report.pageErrors.push(error.message));
  const open = async () => {
    await page.goto(origin);
    await page.locator('.timeline-pane [data-asset-id="0"]').click();
    await expect(page.locator('.lightbox-img-xl')).toBeVisible();
  };
  const visibility = hidden => page.evaluate(value => { window.fixtureHidden = value; document.dispatchEvent(new Event('visibilitychange')); }, hidden);
  await open();
  await expect(page.locator('.lightbox')).toBeFocused();
  await page.keyboard.press('Space');
  await expect(page.getByRole('button', { name: '暂停幻灯片', exact: true })).toBeVisible();
  await page.keyboard.press('Space');
  await expect(page.getByRole('button', { name: '播放幻灯片', exact: true })).toBeVisible();
  check('open then actual Space key toggles slideshow without closing');
  await page.locator('.timeline-pane [data-asset-id="1"]').evaluate(el => el.focus());
  assert.ok(await page.evaluate(() => !document.activeElement.closest('.grid-cell')));
  const coveredCell = await page.locator('.timeline-pane [data-asset-id="1"]').boundingBox();
  await page.mouse.click(coveredCell.x + coveredCell.width / 2, coveredCell.y + coveredCell.height / 2);
  await expect(page.locator('.lightbox-count')).toHaveText('1 / 2000');
  check('native modal prevents background grid focus and pointer activation');
  for (const key of ['Tab', 'Shift+Tab']) {
    for (let i = 0; i < 16; i++) {
      await page.keyboard.press(key);
      const focus = await page.evaluate(() => ({ tag: document.activeElement.tagName, inside: !!document.activeElement.closest('.lightbox') }));
      report.focus.push(focus);
      assert.ok(focus.inside, `${key} escaped viewer: ${focus.tag}`);
    }
  }
  await expect(page.locator('.lightbox-exif')).toBeVisible();
  await page.screenshot({ path: join(output, 'lightbox-focus-2026-10-03.png') });
  await page.keyboard.press('Escape');
  await expect(page.locator('.timeline-pane [data-asset-id="0"]')).toBeFocused();
  check('Tab/Shift+Tab contained; Escape restored clicked cell');

  await open();
  await page.evaluate(() => { for (let i = 0; i < 10; i++) window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', repeat: true })); window.fixtureHidden = true; document.dispatchEvent(new Event('visibilitychange')); });
  const hiddenAt = Date.now();
  await page.waitForTimeout(400);
  assert.equal(report.api.filter(call => call.at > hiddenAt && (call.path === '/api/exif/10' || /\/thumb\/(8|9|10|11|12)\/.*\/xl/.test(call.path))).length, 0);
  await visibility(false);
  await expect(page.locator('.lightbox-img-xl')).toHaveAttribute('src', /\/10\//);
  await expect(page.locator('.lightbox-img-xl')).toBeVisible();
  await expect(page.getByRole('button', { name: '播放幻灯片', exact: true })).toBeVisible();
  check('hide before settle started no EXIF/neighbors/selected XL; return loaded selected without slideshow restart');

  await open();
  delayedPages = true;
  await page.evaluate(() => {
    for (let i = 0; i < 1001; i++) window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', repeat: true }));
    for (let i = 0; i < 1001; i++) window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', repeat: true }));
  });
  await page.keyboard.press('Escape');
  const closedAt = Date.now();
  await page.waitForTimeout(1300);
  report.pagesStartedAfterClose = report.api.filter(call => call.at > closedAt && call.path === '/api/items').map(call => call.input.offset);
  assert.deepEqual(report.pagesStartedAfterClose, []);
  delayedPages = false;
  check('1001 forward/back repeat events released obsolete pages; no metadata started after close');

  await open();
  await page.keyboard.press('ArrowRight');
  const video = page.locator('video');
  await expect.poll(() => video.evaluate(el => el.currentTime > 0 && !el.paused && el.duration === 12)).toBe(true);
  assert.ok(await video.evaluate(el => el.controls));
  await visibility(true);
  await expect.poll(() => video.evaluate(el => el.paused)).toBe(true);
  await visibility(false);
  await expect.poll(() => video.evaluate(el => el.paused)).toBe(true);
  check('real muted autoplay video paused on hide before slideshow start and stayed paused on return');
  await page.getByRole('button', { name: '播放幻灯片', exact: true }).click();
  await expect.poll(() => video.evaluate(el => !el.paused)).toBe(true);
  await video.evaluate(el => el.pause());
  await expect(page.getByRole('button', { name: '播放幻灯片', exact: true })).toBeVisible();
  check('native video pause stops slideshow');
  report.videoBeforeSeek = await video.evaluate(el => ({ duration: el.duration, seekable: Array.from({ length: el.seekable.length }, (_, i) => [el.seekable.start(i), el.seekable.end(i)]) }));
  await video.evaluate(el => { el.currentTime = 4; el.muted = false; el.volume = 0.5; });
  await expect.poll(() => video.evaluate(el => ({ currentTime: el.currentTime, muted: el.muted, volume: el.volume, seekable: Array.from({ length: el.seekable.length }, (_, i) => [el.seekable.start(i), el.seekable.end(i)]) }))).toMatchObject({ currentTime: 4, muted: false, volume: 0.5 });
  await video.focus();
  await page.keyboard.press('Space');
  await expect.poll(() => video.evaluate(el => !el.paused)).toBe(true);
  await page.keyboard.press('Space');
  await expect.poll(() => video.evaluate(el => el.paused)).toBe(true);
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => video.evaluate(el => el.currentTime)).toBeGreaterThan(4);
  await expect(page.locator('.lightbox-count')).toHaveText('2 / 2000');
  await expect(page.getByRole('button', { name: '播放幻灯片', exact: true })).toBeVisible();
  check('actual native video Space/ArrowRight keys play, pause and seek without navigating or starting slideshow');
  await video.hover();
  await page.screenshot({ path: join(output, 'lightbox-video-controls-2026-10-03.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await video.hover();
  await page.screenshot({ path: join(output, 'lightbox-video-narrow-2026-10-03.png') });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole('button', { name: '播放幻灯片', exact: true }).click();
  await video.evaluate(el => { el.currentTime = el.duration - 0.15; });
  await expect(page.locator('.lightbox-count')).toHaveText('3 / 2000');
  check('real video seek/audio properties work; slideshow advances only on video end');

  expired = true;
  await expect(page.locator('.relogin-backdrop')).toBeVisible();
  await expect(page.getByLabel('密码', { exact: true })).toBeFocused();
  for (const key of ['Tab', 'Shift+Tab']) {
    for (let i = 0; i < 10; i++) {
      await page.keyboard.press(key);
      assert.ok(await page.evaluate(() => !!document.activeElement.closest('.relogin-backdrop')), `${key} escaped re-login`);
    }
  }
  await page.keyboard.press('Escape');
  await expect(page.locator('.lightbox')).toBeVisible();
  await expect(page.locator('.relogin-backdrop')).toBeVisible();
  await page.screenshot({ path: join(output, 'lightbox-relogin-layer-2026-10-03.png') });
  await page.getByLabel('密码', { exact: true }).fill('fixture-password');
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(page.locator('.relogin-backdrop')).toHaveCount(0);
  assert.ok(await page.evaluate(() => !!document.activeElement.closest('.lightbox')));
  check('re-login is top modal, contains focus, blocks Escape, and restores viewer focus after login');
  await page.keyboard.press('Escape');
  await expect(page.locator('.timeline-pane [data-asset-id="0"]')).toBeFocused();
  check('closing viewer after re-login restores the original grid trigger');
  assert.deepEqual(report.pageErrors, []);
  check('zero browser page errors');
  report.result = 'PASS';
} finally {
  await writeFile(join(output, 'lightbox-lifecycle-2026-10-03.json'), JSON.stringify(report, null, 2));
  await browser?.close();
  await new Promise(done => server.close(done));
  if (process.env.LIGHTBOX_ARTIFACT_DIR) await rm(scratch, { recursive: true, force: true });
  console.log('Artifacts:', output);
}
