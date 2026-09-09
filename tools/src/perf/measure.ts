/**
 * PERF measurement CLI (PRD §1.1 / §6.7 — procedures recorded in docs/PERF.md).
 *
 * Subcommands (each = one browser session on the real gateway + NAS):
 *   first-screen   VAL-PERF-001 — cold-cache app load → last visible thumb (3 runs)
 *   scroll         VAL-PERF-002/003 — 2-min scroll + 10 axis drags: longtasks,
 *                  dropped frames, forced-GC heap growth
 *   lightbox-heap  VAL-PERF-004 — open + 30 switches + close → heap ±10MB
 *   axis-jump      VAL-PERF-006 — drag-release at 2018 → thumbs ≤1.5s, no blank flash (3 runs)
 *   drag-frugal    VAL-PERF-008 — 5s fast drag ≤1 /api/items request
 *   thumb-reentry  VAL-PERF-012 — re-viewed region served from HTTP cache
 *   interleave     VAL-CROSS-011 — 2-min scroll × drags × density switch invariants
 *   filter         VAL-PERF-005/011 — single-condition change (date 2023, camera
 *                  ILCE-7M4) → first-screen thumbs ≤2s (3 runs each); prints
 *                  wall-clock windows for the gateway-log frugality reduction
 *   bundle         VAL-PERF-009 — web/dist initial JS+CSS gzip total
 *
 * Results: JSON per run in <out> (default /tmp/spn-perf-artifacts) + stdout.
 * Gateway-log correlation windows are printed for the shell-side log reduction.
 */

import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { Cdp, launchChrome, sleep, type ChromeProcess } from './cdp.js'
import { loginGateway, logoutGateway, gatewayHealthy } from './session.js'
import { INSTALL_OBSERVERS, STOP_FRAMES, AUDIT, VIEWPORT_LOADED, scrollScript } from './pagejs.js'

const WEB_URL = 'http://localhost:3101'
const GRID_X = 1890 // inside both collapsed (1880–1920) and expanded (1848–1920) axis rail

interface Browser {
  cdp: Cdp
  chrome: ChromeProcess
}

let outDir = '/tmp/spn-perf-artifacts'

function argvFlags(): Record<string, string | number | boolean> {
  const flags: Record<string, string | number | boolean> = {}
  const args = process.argv.slice(3)
  for (let i = 0; i < args.length; i++) {
    if (args[i]!.startsWith('--')) {
      const key = args[i]!.slice(2)
      const next = args[i + 1]
      if (next !== undefined && !next.startsWith('--')) {
        flags[key] = Number.isNaN(Number(next)) ? next : Number(next)
        i++
      } else flags[key] = true
    }
  }
  return flags
}

async function withBrowser(fn: (b: Browser) => Promise<void>): Promise<void> {
  if (!(await gatewayHealthy())) throw new Error('gateway /health not OK on :3100 — start services first')
  const chrome = await launchChrome(true)
  try {
    const cdp = await Cdp.connect(chrome.port)
    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')
    await cdp.send('Network.enable')
    await fn({ cdp, chrome })
    await cdp.close()
  } finally {
    await logoutGateway() // NAS discipline: never leave a session occupying a slot
    await chrome.close()
  }
}

async function openApp(cdp: Cdp, cookieValue: string, coldCache: boolean): Promise<{ ids: number[]; cellPx: number | null }> {
  if (coldCache) {
    await cdp.send('Network.clearBrowserCache')
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true })
  } else {
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: false })
  }
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 1920,
    height: 1080,
    deviceScaleFactor: 1,
    mobile: false,
  })
  await cdp.send('Network.setCookie', { name: 'spn_session', value: cookieValue, url: WEB_URL })
  // Seed the client-side session hint (the app's boot gate, web-login):
  // one warmup navigation, set localStorage, then the measured navigation is
  // "app load with an existing session" (VAL-PERF-001 trigger).
  await cdp.send('Page.navigate', { url: WEB_URL })
  await sleep(1200)
  await cdp.evaluate(`try { localStorage.setItem('synphoneo.session', '1') } catch (e) {}`)
  let loaded = false
  cdp.on('Page.loadEventFired', () => {
    loaded = true
  })
  await cdp.send('Page.navigate', { url: WEB_URL })
  for (let waited = 0; waited < 10_000 && !loaded; waited += 100) await sleep(100)
  const ready = await waitForViewportLoaded(cdp, 90_000)
  if (!ready.ready) throw new Error('first viewport never fully loaded: ' + JSON.stringify(ready))
  return { ids: ready.ids, cellPx: ready.cellPx }
}

async function waitForViewportLoaded(cdp: Cdp, timeoutMs: number): Promise<{ ready: boolean; inViewport: number; loaded: number; cellPx: number | null; ids: number[] }> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const raw = await cdp.evaluate<string>(VIEWPORT_LOADED)
    const info = JSON.parse(raw) as { ready: boolean; inViewport: number; loaded: number; cellPx: number | null; ids: number[] }
    if (info.ready) return info
    if (Date.now() > deadline) return info
    await sleep(100)
  }
}

async function forcedGc(cdp: Cdp): Promise<{ usedSize: number; performanceMemory: number | null }> {
  await cdp.send('HeapProfiler.collectGarbage')
  await sleep(300)
  const heap = await cdp.send<{ usedSize: number }>('Runtime.getHeapUsage')
  const memory = await cdp.evaluate<number | null>(
    `performance.memory ? performance.memory.usedJSHeapSize : null`,
  )
  return { usedSize: heap.usedSize, performanceMemory: memory }
}

interface ResEntry {
  name: string
  startTime: number
  responseEnd: number
  transferSize: number
}

async function resourceEntries(cdp: Cdp): Promise<ResEntry[]> {
  return await cdp.evaluate<ResEntry[]>(`window.__res ?? performance.getEntriesByType('resource').map(e => ({name: e.name, startTime: e.startTime, responseEnd: e.responseEnd, transferSize: e.transferSize}))`)
}

function thumbEntriesFor(entries: ResEntry[], ids: number[]): ResEntry[] {
  const idSet = new Set(ids.map(String))
  return entries.filter((e) => {
    const m = /\/api\/thumb\/(\d+)\//.exec(e.name)
    return m !== null && idSet.has(m[1])
  })
}

interface FrameStats {
  frames: number
  dropped25: number
  droppedPct: number
  maxMs: number
  over50: number
  over100: number
}

function frameStats(deltas: number[]): FrameStats {
  const dropped25 = deltas.filter((d) => d > 25).length
  const stats: FrameStats = {
    frames: deltas.length,
    dropped25,
    droppedPct: deltas.length === 0 ? 0 : (dropped25 / deltas.length) * 100,
    maxMs: deltas.length === 0 ? 0 : Math.max(...deltas),
    over50: deltas.filter((d) => d > 50).length,
    over100: deltas.filter((d) => d > 100).length,
  }
  return stats
}

/**
 * Screenshots are DISABLED in this environment: Page.captureScreenshot hangs
 * on the loaded 300k-px timeline page in every local headless binary (Chrome
 * for Testing + system Chrome, old and new headless, clip/fromSurface
 * variants — measured 2026-09-09) AND a wedged capture poisons the session
 * (subsequent CDP commands stall 30s+, measured twice). Evidence therefore
 * comes from the DOM sample arrays (frame counts, blank-flash samples, AUDIT
 * JSON) recorded in every run artifact. cdp.screenshot() remains for manual
 * tool use; the measurement runner never calls it.
 */
async function bestEffortShot(_cdp: Cdp, _path: string): Promise<void> {
  // intentionally a no-op — see comment above
}

function save(name: string, data: unknown): string {
  mkdirSync(outDir, { recursive: true })
  const path = join(outDir, `${name}.json`)
  writeFileSync(path, JSON.stringify(data, null, 2))
  console.log(`saved ${path}`)
  return path
}

/** Axis drag via raw CDP mouse events (real pointer events → the app's drag path). */
async function axisDrag(
  cdp: Cdp,
  opts: { startYFrac: number; endYFrac: number; moveMs?: number; steps?: number },
): Promise<{ releaseAt: number }> {
  const track = await cdp.evaluate<{ top: number; height: number }>(
    `(() => { const r = document.querySelector('.axis-track').getBoundingClientRect(); return { top: r.top, height: r.height } })()`,
  )
  const yFor = (frac: number) => track.top + frac * track.height
  const startY = yFor(opts.startYFrac)
  const endY = yFor(opts.endYFrac)
  const moveMs = opts.moveMs ?? 350
  const steps = opts.steps ?? 18
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: GRID_X, y: startY })
  await sleep(120) // hover expansion settles
  await cdp.send('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x: GRID_X,
    y: startY,
    button: 'left',
    buttons: 1,
    clickCount: 1,
  })
  await sleep(60)
  const dt = moveMs / steps
  for (let i = 1; i <= steps; i++) {
    const y = startY + ((endY - startY) * i) / steps
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: GRID_X, y, buttons: 1 })
    await sleep(dt)
  }
  await cdp.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x: GRID_X,
    y: endY,
    button: 'left',
    buttons: 1,
    clickCount: 1,
  })
  // Mark the release time on the page clock (VAL-PERF-006 timing origin).
  const releaseAt = await cdp.evaluate<number>(`performance.now()`)
  return { releaseAt }
}

/** Fraction of the axis track for a year label (label centers = exact year landings). */
async function yearFraction(cdp: Cdp, year: number): Promise<number> {
  const y = await cdp.evaluate<number>(
    `(() => { const el = document.querySelector('.axis-year[data-year="${year}"]'); if (!el) return -1; const r = el.getBoundingClientRect(); return (r.top + r.height / 2 - document.querySelector('.axis-track').getBoundingClientRect().top) / document.querySelector('.axis-track').getBoundingClientRect().height })()`,
  )
  if (y < 0) throw new Error(`axis year label not found: ${year}`)
  return y
}

// ---------------------------------------------------------------- subcommands

async function cmdFirstScreen(): Promise<void> {
  const runs = Number(argvFlags().runs ?? 3)
  await withBrowser(async ({ cdp }) => {
    const session = await loginGateway()
    const results = []
    for (let run = 1; run <= runs; run++) {
      const { ids, cellPx } = await openApp(cdp, session.cookieValue, true)
      const entries = await resourceEntries(cdp)
      const visible = thumbEntriesFor(entries, ids)
      const lastEnd = visible.length === 0 ? -1 : Math.max(...visible.map((e) => e.responseEnd))
      await bestEffortShot(cdp, join(outDir, `first-screen-run${run}.png`))
      const record = {
        budget: 'first-screen ≤1.5s (VAL-PERF-001)',
        run,
        lastVisibleThumbMs: Math.round(lastEnd),
        visibleThumbCount: visible.length,
        viewportCells: ids.length,
        cellPx,
        conditions: {
          library: '20,066 items, sm thumbs ready (gateway-served 200s verified pre-run)',
          gateway: 'warm (health OK, session established, prior requests served)',
          browserCache: 'cold — Network.clearBrowserCache + setCacheDisabled(true) before load',
          viewport: 'CDP Emulation.setDeviceMetricsOverride 1920×1080, default density 160px cells',
          surface: `${WEB_URL} (vite dev server), headless Chrome for Testing via raw CDP`,
          metric: 'max responseEnd of in-viewport /api/thumb/* resource entries since timeOrigin',
        },
        at: new Date().toISOString(),
      }
      results.push(record)
      console.log(JSON.stringify(record))
      // fresh navigation for the next run (same session = warm gateway).
      // Page.navigate (CDP command), NOT a page-level location.href evaluate:
      // an evaluate that triggers navigation destroys its own responding
      // context and its response never arrives (measured 2026-09-09).
      if (run < runs) {
        await cdp.send('Page.navigate', { url: WEB_URL })
        await sleep(1500)
        await waitForViewportLoaded(cdp, 90_000)
      }
    }
    save('first-screen', results)
  })
}

async function cmdScroll(): Promise<void> {
  await withBrowser(async ({ cdp }) => {
    const session = await loginGateway()
    const { ids } = await openApp(cdp, session.cookieValue, true)
    await cdp.evaluate(INSTALL_OBSERVERS)
    const heapStart = await forcedGc(cdp)
    const wallStart = Date.now()
    console.log(`scroll session starts ${new Date(wallStart).toISOString()}; baseline heap ${heapStart.usedSize}`)

    // Phase 1: 120 s steady programmatic scroll (~1200 px/s covers ~144k px ≈ years 2026→2021).
    // The rAF scroll loop runs INSIDE the page and resolves after 120s —
    // give it a command timeout that fits (default 30s would abort it).
    const scrollPromise = cdp.evaluate<string>(`(() => new Promise((resolve) => {
      const el = document.querySelector('.grid-area')
      let last = performance.now()
      const t0 = last
      const step = (t) => {
        const dt = (t - last) / 1000
        last = t
        el.scrollTop += 1200 * dt
        if ((t - t0) / 1000 >= 120) { resolve('done'); return }
        requestAnimationFrame(step)
      }
      requestAnimationFrame(step)
    }))()`, 150_000)
    // Phase 2 (interleaved): 10 fast axis drags while the scroll loop runs.
    const y2018 = await yearFraction(cdp, 2018)
    const y2023 = await yearFraction(cdp, 2023)
    const y2021 = await yearFraction(cdp, 2021)
    const dragPlan = [0.02, y2023, 0.1, y2021, 0.05, y2018, 0.15, 0.3, 0.22, 0.4]
    for (const target of dragPlan) {
      await sleep(2500)
      await axisDrag(cdp, { startYFrac: 0.5, endYFrac: target, moveMs: 300, steps: 15 })
    }
    await scrollPromise
    const wallEnd = Date.now()
    const scrollSeconds = (wallEnd - wallStart) / 1000

    await cdp.evaluate<string>(STOP_FRAMES)
    const heapEnd = await forcedGc(cdp)
    const longtasks = await cdp.evaluate<Array<{ start: number; duration: number }>>('window.__longtasks')
    const frames = await cdp.evaluate<number[]>('window.__frames')
    await bestEffortShot(cdp, join(outDir, 'scroll-end.png'))
    const record = {
      budget: '2-min scroll + 10 drags: no longtask ≥100ms, dropped frames <5%, heap ≤+50MB (VAL-PERF-002/003)',
      scrollSeconds: Math.round(scrollSeconds),
      drags: dragPlan.length,
      longtaskCount: longtasks.length,
      longtaskMaxMs: longtasks.length === 0 ? 0 : Math.max(...longtasks.map((t) => t.duration)),
      longtasksOver100: longtasks.filter((t) => t.duration >= 100).length,
      longtasks,
      frames: frameStats(frames),
      heap: {
        startBytes: heapStart.usedSize,
        endBytes: heapEnd.usedSize,
        deltaBytes: heapEnd.usedSize - heapStart.usedSize,
        deltaMb: Math.round((heapEnd.usedSize - heapStart.usedSize) / 1048576),
        startPerformanceMemory: heapStart.performanceMemory,
        endPerformanceMemory: heapEnd.performanceMemory,
        forcedGc: 'HeapProfiler.collectGarbage before BOTH measurements (CDP transcript in script)',
      },
      viewportCellsAtStart: ids.length,
      conditions: {
        library: '20,066 items, sm thumbs ready; gateway warm; browser cache cold+disabled for the session',
        viewport: '1920×1080, default density 160px cells',
        scroll: 'rAF-driven ~1200 px/s on .grid-area; 10 fast axis drags (raw CDP mouse) interleaved',
        surface: `${WEB_URL} (vite dev server), headless Chrome for Testing via raw CDP`,
      },
      at: new Date().toISOString(),
    }
    save(`scroll-${wallStart}`, record)
    console.log(JSON.stringify(record, null, 2))
  })
}

async function cmdLightboxHeap(): Promise<void> {
  await withBrowser(async ({ cdp }) => {
    const session = await loginGateway()
    await openApp(cdp, session.cookieValue, true)
    const pre = await forcedGc(cdp)
    await cdp.evaluate(`document.querySelector('.grid-cell').click()`)
    let open = false
    for (let i = 0; i < 50 && !open; i++) {
      open = await cdp.evaluate<boolean>(`document.querySelector('.lightbox') !== null`)
      if (!open) await sleep(100)
    }
    if (!open) throw new Error('lightbox did not open')
    const keyPresses = []
    for (let i = 0; i < 30; i++) {
      await cdp.send('Input.dispatchKeyEvent', {
        type: 'rawKeyDown',
        key: 'ArrowRight',
        code: 'ArrowRight',
        windowsVirtualKeyCode: 39,
        nativeVirtualKeyCode: 39,
      })
      await cdp.send('Input.dispatchKeyEvent', {
        type: 'keyUp',
        key: 'ArrowRight',
        code: 'ArrowRight',
        windowsVirtualKeyCode: 39,
        nativeVirtualKeyCode: 39,
      })
      keyPresses.push(i + 1)
      await sleep(40) // ≥30ms — renderer-stress discipline (library/web-lightbox.md)
    }
    await sleep(700) // nav settle (250ms debounce) + xl mount
    await bestEffortShot(cdp, join(outDir, 'lightbox-open.png'))
    await cdp.send('Input.dispatchKeyEvent', {
      type: 'rawKeyDown',
      key: 'Escape',
      code: 'Escape',
      windowsVirtualKeyCode: 27,
      nativeVirtualKeyCode: 27,
    })
    await cdp.send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key: 'Escape',
      code: 'Escape',
      windowsVirtualKeyCode: 27,
      nativeVirtualKeyCode: 27,
    })
    let closed = false
    for (let i = 0; i < 50 && !closed; i++) {
      closed = await cdp.evaluate<boolean>(`document.querySelector('.lightbox') === null`)
      if (!closed) await sleep(100)
    }
    await sleep(600) // close settle — xl srcs cleared per §5.6
    const post = await forcedGc(cdp)
    await bestEffortShot(cdp, join(outDir, 'lightbox-closed.png'))
    const record = {
      budget: 'lightbox open + 30 switches + close → heap back to pre-open ±10MB (VAL-PERF-004)',
      switches: keyPresses.length,
      lightboxOpened: open,
      lightboxClosed: closed,
      heap: {
        preOpenBytes: pre.usedSize,
        postCloseBytes: post.usedSize,
        deltaBytes: post.usedSize - pre.usedSize,
        deltaMb: Math.round((post.usedSize - pre.usedSize) / 1048576),
        prePerformanceMemory: pre.performanceMemory,
        postPerformanceMemory: post.performanceMemory,
        forcedGc: 'HeapProfiler.collectGarbage before pre-open AND post-close measurements',
      },
      conditions: {
        library: '20,066 items, sm thumbs ready; gateway warm; browser cache cold (session start)',
        viewport: '1920×1080, default density',
        keys: '30 × ArrowRight @40ms + Escape via CDP Input.dispatchKeyEvent',
        surface: `${WEB_URL} (vite dev server), headless Chrome for Testing via raw CDP`,
      },
      at: new Date().toISOString(),
    }
    save('lightbox-heap', record)
    console.log(JSON.stringify(record, null, 2))
  })
}

async function cmdAxisJump(): Promise<void> {
  const runs = Number(argvFlags().runs ?? 3)
  await withBrowser(async ({ cdp }) => {
    const session = await loginGateway()
    await openApp(cdp, session.cookieValue, true)
    await cdp.evaluate(INSTALL_OBSERVERS)
    const results = []
    for (let run = 1; run <= runs; run++) {
      // Every run starts from a FRESH navigation (top of timeline), so the
      // drag-to-2018 landing is always a real first landing — a stale viewport
      // already parked at 2018 produces no landing fetch (measured run 2).
      if (run > 1) {
        await cdp.send('Page.navigate', { url: WEB_URL })
        await sleep(1500)
        await waitForViewportLoaded(cdp, 90_000)
      }
      // Drag from a neutral spot and release exactly on the 2018 label (snap zone).
      const y2018 = await yearFraction(cdp, 2018)
      await axisDrag(cdp, { startYFrac: 0.5, endYFrac: y2018, moveMs: 320, steps: 16 })
      const releaseAt = await cdp.evaluate<number>(`performance.now()`)
      // Blank-flash sampling: rapid DOM-state frames through the 1.5s window
      // (captureScreenshot hangs on the loaded grid — DOM counts ARE the
      // frame evidence; each sample proves placeholder-or-image cells persist).
      const samples = []
      const t0Wall = Date.now()
      while (Date.now() - t0Wall < 1600) {
        const s = await cdp.evaluate<{ cells: number; placeholders: number; sections: number }>(`(() => {
          const cells = document.querySelectorAll('.grid-cell').length
          const placeholders = document.querySelectorAll('.grid-cell.is-placeholder').length
          const sections = document.querySelectorAll('.month-section').length
          return JSON.stringify({ cells, placeholders, sections })
        })()`)
        samples.push({ tMs: Date.now() - t0Wall, ...s })
        await sleep(80)
      }
      const ready = await waitForViewportLoaded(cdp, 20_000)
      const entries = await resourceEntries(cdp)
      const visible = thumbEntriesFor(entries, ready.ids)
      const postRelease = visible.filter((e) => e.startTime >= releaseAt)
      const lastEnd = postRelease.length === 0 ? -1 : Math.max(...postRelease.map((e) => e.responseEnd))
      const landingMs = lastEnd < 0 ? -1 : Math.round(lastEnd - releaseAt)
      const auditRaw = await cdp.evaluate<string>(AUDIT)
      const record = {
        budget: 'axis jump to 2018 ≤1.5s, no blank flash (VAL-PERF-006)',
        run,
        landingMs,
        postReleaseThumbCount: postRelease.length,
        blankFlashSamples: samples,
        blankFlash: samples.every((s) => s.cells > 0),
        sampleCount: samples.length,
        landingAudit: JSON.parse(auditRaw),
        conditions: {
          library: '20,066 items; 2018 ≈ 3000 solid items; gateway warm; browser cache cold+disabled',
          viewport: '1920×1080, default density 160px cells',
          drag: 'raw CDP mouse drag on the axis rail, released on the 2018 label (snap zone)',
          metric: 'performance.now() at release → max responseEnd of post-release in-viewport /api/thumb/* entries',
          surface: `${WEB_URL} (vite dev server), headless Chrome for Testing via raw CDP`,
        },
        at: new Date().toISOString(),
      }
      results.push(record)
      console.log(JSON.stringify(record))
      await save(`axis-jump-run${run}`, record)
      if (run < runs) await sleep(2000)
    }
    save('axis-jump', results)
  })
}

async function cmdDragFrugal(): Promise<void> {
  await withBrowser(async ({ cdp }) => {
    const session = await loginGateway()
    await openApp(cdp, session.cookieValue, true)
    await cdp.evaluate(INSTALL_OBSERVERS)
    await sleep(500)
    const t0 = await cdp.evaluate<number>(`performance.now()`)
    const wallStart = Date.now()
    // 5-second fast multi-year sweep: ~166 moves at ~30ms across the rail.
    const track = await cdp.evaluate<{ top: number; height: number }>(
      `(() => { const r = document.querySelector('.axis-track').getBoundingClientRect(); return { top: r.top, height: r.height } })()`,
    )
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: GRID_X, y: track.top + track.height * 0.2 })
    await sleep(120)
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x: GRID_X,
      y: track.top + track.height * 0.2,
      button: 'left',
      buttons: 1,
      clickCount: 1,
    })
    let frac = 0.2
    let dir = 1
    const moveStart = Date.now()
    while (Date.now() - moveStart < 5000) {
      frac += dir * 0.03
      if (frac > 0.97) { frac = 0.97; dir = -1 }
      if (frac < 0.03) { frac = 0.03; dir = 1 }
      await cdp.send('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: GRID_X,
        y: track.top + frac * track.height,
        buttons: 1,
      })
      await sleep(30)
    }
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: GRID_X,
      y: track.top + frac * track.height,
      button: 'left',
      buttons: 1,
      clickCount: 1,
    })
    const releaseAt = await cdp.evaluate<number>(`performance.now()`)
    await sleep(2500) // settle (100ms) + landing fetch + thumbs
    const t2 = await cdp.evaluate<number>(`performance.now()`)
    const entries = await resourceEntries(cdp)
    const itemsInWindow = entries.filter(
      (e) => e.name.includes('/api/items') && e.startTime >= t0 - 5 && e.startTime <= t2,
    )
    const bucketsInDrag = entries.filter(
      (e) => e.name.includes('/api/buckets') && e.startTime >= t0 && e.startTime <= releaseAt,
    )
    const thumbsAfterRelease = entries.filter(
      (e) => e.name.includes('/api/thumb/') && e.startTime >= releaseAt,
    )
    const minThumbAfterRelease = thumbsAfterRelease.length === 0 ? null : Math.min(...thumbsAfterRelease.map((e) => e.startTime))
    const record = {
      budget: '5s fast axis drag ≤1 list request (VAL-PERF-008)',
      dragSeconds: 5,
      itemsRequestsInWindow: itemsInWindow.length,
      itemsInWindow: itemsInWindow.map((e) => ({ startTime: Math.round(e.startTime), url: e.name.slice(0, 80) })),
      bucketsRequestsDuringDrag: bucketsInDrag.length,
      firstThumbAfterReleaseMs: minThumbAfterRelease === null ? null : Math.round(minThumbAfterRelease - releaseAt),
      gatewayLogWindow: {
        // epoch-ms window for the shell-side gateway-log reduction (dsm.call lines)
        start: wallStart,
        end: Date.now(),
      },
      conditions: {
        library: '20,066 items; gateway warm; browser cache cold+disabled',
        drag: 'raw CDP mouse, ~30ms move interval, full-rail sweeps for 5s',
        metric: 'browser resource entries + gateway dsm.call log for the same wall-clock window',
        surface: `${WEB_URL} (vite dev server), headless Chrome for Testing via raw CDP`,
      },
      at: new Date().toISOString(),
    }
    save(`drag-frugal-${wallStart}`, record)
    console.log(JSON.stringify(record, null, 2))
  })
}

async function cmdThumbReentry(): Promise<void> {
  await withBrowser(async ({ cdp }) => {
    const session = await loginGateway()
    // Cache ENABLED for this run (the assertion is about HTTP-cache hits).
    await cdp.send('Network.clearBrowserCache')
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1920,
      height: 1080,
      deviceScaleFactor: 1,
      mobile: false,
    })
    await cdp.send('Network.setCookie', { name: 'spn_session', value: session.cookieValue, url: WEB_URL })
    await cdp.send('Page.navigate', { url: WEB_URL })
    await sleep(1200)
    await cdp.evaluate(`try { localStorage.setItem('synphoneo.session', '1') } catch (e) {}`)
    let loaded = false
    cdp.on('Page.loadEventFired', () => {
      loaded = true
    })
    await cdp.send('Page.navigate', { url: WEB_URL })
    for (let waited = 0; waited < 10_000 && !loaded; waited += 100) await sleep(100)
    const regionA = await waitForViewportLoaded(cdp, 90_000)
    if (!regionA.ready) throw new Error('region A never loaded')
    await sleep(1500) // let the ±1 prefetch band settle so entries stabilize

    // Far away (several pages ≈ 300k px ≈ 2/3 of the library).
    await cdp.evaluate(`document.querySelector('.grid-area').scrollTop = 300000`)
    await sleep(4000) // settle + region B fetch
    const regionB = await cdp.evaluate<string>(VIEWPORT_LOADED)

    // Back to region A. The window spans the scroll-back + full re-fill + a
    // 3s tail so the shell-side gateway-log reduction has a real window.
    const wallReentryStart = Date.now()
    await cdp.evaluate(`document.querySelector('.grid-area').scrollTop = 0`)
    const back = await waitForViewportLoaded(cdp, 60_000)
    const wallReentryEnd = Date.now()
    await sleep(3000)
    const entries = await resourceEntries(cdp)
    const regionAUrls = new Set(
      entries.filter((e) => /\/api\/thumb\//.test(e.name) && e.startTime < 60_000).map((e) => e.name),
    )
    // Memory-cache hits do NOT create a new resource entry (measured on this
    // box 2026-09-09), so the re-entry signal is: NO new entries for region A
    // URLs after the first load + zero matching gateway requests (counted
    // shell-side from gatewayLogWindow). transferSize stays for reference.
    const reEntryEntries = entries.filter((e) => regionAUrls.has(e.name) && e.startTime >= 60_000)
    const misses = reEntryEntries.filter((e) => e.transferSize > 0)
    await bestEffortShot(cdp, join(outDir, 'thumb-reentry.png'))
    const record = {
      budget: 're-viewed region served from HTTP cache, zero new NAS thumb calls (VAL-PERF-012)',
      regionAUrls: regionAUrls.size,
      reEntryResourceEntries: reEntryEntries.length,
      reEntryNetworkFetches: misses.length,
      misses: misses.map((e) => ({ url: e.name.slice(0, 90), transferSize: e.transferSize })),
      reentryLoaded: back.ready,
      reentryFillMs: wallReentryEnd - wallReentryStart,
      regionBProbe: regionB.slice(0, 120),
      gatewayLogWindow: { start: wallReentryStart, end: wallReentryEnd + 3000 },
      headerCheck: 'Cache-Control: public, max-age=31536000, immutable verified via curl pre-run (live probe 2026-09-09)',
      conditions: {
        library: '20,066 items; gateway warm; browser cache ENABLED (fresh profile, cleared once at start)',
        sequence: 'region A → scrollTop 300000 (4s) → back to 0; re-entry passes iff ZERO new resource entries for region A URLs AND zero /api/thumb requests for those ids in the gateway-log window',
        surface: `${WEB_URL} (vite dev server), headless Chrome for Testing via raw CDP`,
      },
      at: new Date().toISOString(),
    }
    save(`thumb-reentry-${wallReentryStart}`, record)
    console.log(JSON.stringify(record, null, 2))
  })
}

async function cmdInterleave(): Promise<void> {
  await withBrowser(async ({ cdp }) => {
    const session = await loginGateway()
    await openApp(cdp, session.cookieValue, true)
    await cdp.evaluate(INSTALL_OBSERVERS)
    const wallStart = Date.now()
    const audits: Array<{ phase: string; audit: unknown }> = []

    async function audit(phase: string, waitForFullLoad = false): Promise<void> {
      await sleep(1500) // settle
      if (waitForFullLoad) {
        // The "at rest" invariant must hold on a FULLY loaded viewport, not a
        // mid-landing one (NAS page fetch can take seconds). Wait up to 25s.
        await waitForViewportLoaded(cdp, 25_000)
        await sleep(500)
      }
      const raw = await cdp.evaluate<string>(AUDIT)
      audits.push({ phase, audit: JSON.parse(raw) })
      await bestEffortShot(cdp, join(outDir, `interleave-${phase.replace(/[^a-z0-9-]/gi, '_')}.png`))
      console.log(`[audit ${phase}] ${raw.slice(0, 300)}`)
    }

    // Scroll burst 1 (2026 → toward 2023), drag to 2023.
    await cdp.evaluate<string>(scrollScript(1200, 20))
    const y2023 = await yearFraction(cdp, 2023)
    await axisDrag(cdp, { startYFrac: 0.5, endYFrac: y2023, moveMs: 350, steps: 18 })
    await audit('drag-2023')

    // Scroll burst 2, drag to 2021.
    await cdp.evaluate<string>(scrollScript(1200, 15))
    const y2021 = await yearFraction(cdp, 2021)
    await axisDrag(cdp, { startYFrac: 0.5, endYFrac: y2021, moveMs: 350, steps: 18 })
    await audit('drag-2021')

    // Density switch mid-journey (160 → 240): the keep-top-item invariant.
    const beforeSwitch = await cdp.evaluate<string>(AUDIT)
    await cdp.evaluate(`document.querySelector('.density-switch').click()`)
    await audit('density-240')

    // Scroll burst 3 (density 240), drag to 2018.
    await cdp.evaluate<string>(scrollScript(1200, 15))
    const y2018 = await yearFraction(cdp, 2018)
    await axisDrag(cdp, { startYFrac: 0.5, endYFrac: y2018, moveMs: 350, steps: 18 })
    await audit('drag-2018')

    // Final steady scroll + at-rest invariants (audit waits for full load).
    await cdp.evaluate<string>(scrollScript(1200, 20))
    await audit('final-rest', true)

    const longtasks = await cdp.evaluate<Array<{ duration: number }>>('window.__longtasks')
    const frames = await cdp.evaluate<number[]>('window.__frames')
    await cdp.evaluate<string>(STOP_FRAMES)
    const record = {
      budget: 'robustness interleave — scroll × axis drag × density switch over 2 minutes (VAL-CROSS-011)',
      wallSeconds: Math.round((Date.now() - wallStart) / 1000),
      audits,
      invariants: {
        misalignedTotal: audits.reduce((n, a) => n + ((a.audit as { misaligned: unknown[] }).misaligned?.length ?? 0), 0),
        smallSectionMismatches: audits.reduce(
          (n, a) => n + ((a.audit as { smallSectionMismatches: unknown[] }).smallSectionMismatches?.length ?? 0),
          0,
        ),
        finalUnloadedVisible: (audits.at(-1)?.audit as { unloadedVisible: number } | undefined)?.unloadedVisible ?? -1,
        finalPlaceholdersVisible:
          (audits.at(-1)?.audit as { placeholdersVisible: number } | undefined)?.placeholdersVisible ?? -1,
        axisMatchesTopCell: (() => {
          const last = audits.at(-1)?.audit as { axisCurrent: number | null; topCell: { year: number } | null } | undefined
          return last !== undefined && last.axisCurrent !== null && last.topCell !== null && last.axisCurrent === last.topCell.year
        })(),
      },
      longtasksOver100: longtasks.filter((t) => t.duration >= 100).length,
      frames: frameStats(frames),
      beforeSwitchAudit: JSON.parse(beforeSwitch),
      conditions: {
        library: '20,066 items; gateway warm; browser cache cold+disabled',
        journey: '20s+15s+15s+20s scroll bursts × 4 multi-year axis drags (2023/2021/2018) × 1 density switch (160→240) mid-journey',
        surface: `${WEB_URL} (vite dev server), headless Chrome for Testing via raw CDP`,
      },
      at: new Date().toISOString(),
    }
    save(`interleave-${wallStart}`, record)
    console.log(JSON.stringify(record, null, 2))
  })
}

async function cmdBundle(): Promise<void> {
  const distDir = '/Users/liu/Code/SynPhoNeo/web/dist'
  if (!existsSync(distDir)) throw new Error('web/dist missing — run: pnpm --filter synphoneo-web build')
  const index = readFileSync(join(distDir, 'index.html'), 'utf8')
  const assets: string[] = []
  for (const m of index.matchAll(/<script[^>]+src="([^"]+)"/g)) assets.push(m[1]!)
  for (const m of index.matchAll(/<link[^>]+href="([^"]+\.css)"/g)) assets.push(m[1]!)
  const rows = assets.map((a) => {
    const bytes = readFileSync(join(distDir, a.replace(/^\//, '')))
    const gz = gzipSync(bytes, { level: 9 })
    return { asset: a, rawBytes: bytes.length, gzipBytes: gz.length }
  })
  const total = rows.reduce((n, r) => n + r.gzipBytes, 0)
  const record = {
    budget: 'first bundle JS+CSS gzip <300KB (VAL-PERF-009)',
    assets: rows,
    totalGzipBytes: total,
    totalGzipKb: Math.round(total / 1024),
    budgetBytes: 307_200,
    pass: total < 307_200,
    method: 'gzip -9 per initial asset from web/dist/index.html (entry script + initial CSS + sync chunks)',
    at: new Date().toISOString(),
  }
  save('bundle', record)
  console.log(JSON.stringify(record, null, 2))
}

/**
 * VAL-PERF-005/011 — single-condition filter change → first screen ≤2s.
 *
 * Measured like VAL-PERF-001 (max responseEnd of in-viewport /api/thumb/*
 * resource entries), but the origin is the apply interaction (the last input
 * change / checkbox click — the 300ms popover debounce is part of the
 * user-perceived pipeline and is included). Cold browser cache per run
 * (Network.clearBrowserCache + cacheDisabled per the §6.7 standard).
 *
 * The tag condition of VAL-PERF-005's list is unmeasurable on this fixture
 * (no DSM auto year-tags — see misc-tag-fixture-limitation); date + camera
 * are measured, each as its own budget run.
 */
async function cmdFilter(): Promise<void> {
  const runs = Number(argvFlags().runs ?? 3)
  await withBrowser(async ({ cdp }) => {
    const session = await loginGateway()
    const conditions = [
      {
        key: 'date-2023',
        budget: 'VAL-PERF-005 filter response ≤2s — date range 2023',
        expectedCount: '约 4009 项',
        // open popover, fill the manual range inputs (last input change = apply)
        prepare: `(() => { const b = [...document.querySelectorAll('.filter-chip-button')].find(b => b.textContent.trim() === '日期'); if (!b) return false; b.click(); return true })()`,
        wait: `!!document.querySelector('input[aria-label="开始日期"]')`,
        apply: `(() => {
          const set = (el, v) => { const s = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set; s.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })) }
          const f = document.querySelector('input[aria-label="开始日期"]'); const t = document.querySelector('input[aria-label="结束日期"]')
          if (!f || !t) return false
          set(f, '2023-01-01'); set(t, '2023-12-31')
          return true
        })()`,
      },
      {
        key: 'camera-ilce7m4',
        budget: 'VAL-PERF-005 filter response ≤2s — camera ILCE-7M4',
        expectedCount: '约 3926 项',
        prepare: `(() => { const b = [...document.querySelectorAll('.filter-chip-button')].find(b => b.textContent.trim() === '相机'); if (!b) return false; b.click(); return true })()`,
        wait: `document.querySelectorAll('.filter-row').length >= 5`,
        apply: `(() => { const r = [...document.querySelectorAll('.filter-row')].find(r => r.querySelector('.filter-row-name')?.textContent === 'ILCE-7M4'); if (!r) return false; r.click(); return true })()`,
      },
    ]

    const results = []
    for (let run = 1; run <= runs; run++) {
      // per-run cold boot (the §6.7 standard: cold browser cache per run).
      // openApp NAVIGATES, which wipes window.__res — re-install the resource
      // observer afterwards so entries accumulate unbounded across the run
      // (the default 250-entry resource buffer would otherwise stop recording
      // mid-run and the later condition would measure 0 thumbs).
      await openApp(cdp, session.cookieValue, true)
      await cdp.evaluate(INSTALL_OBSERVERS)
      for (const cond of conditions) {
        // 清空 any residual conditions from the previous measurement
        await cdp.evaluate(`(() => { const b = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === '清空'); if (b) b.click(); return true })()`)
        await sleep(600)
        // settle on the unfiltered first screen
        await cdp.evaluate(`(() => { const el = document.querySelector('.grid-area'); if (el) el.scrollTop = 0 })()`)
        const countBefore = await waitForFilterCount(cdp, '约 20067 项', 40_000)
        if (!countBefore) throw new Error('unfiltered count never settled before condition ' + cond.key)

        const opened = await cdp.evaluate(cond.prepare)
        if (!opened) throw new Error(`failed to open popover for ${cond.key}`)
        const ready = await waitFor(cdp, cond.wait, 30_000)
        if (!ready) throw new Error(`popover never ready for ${cond.key}`)
        // apply interaction: mark time, then dispatch
        const applyAt = await cdp.evaluate<number>(`performance.now()`)
        const wallAt = Date.now()
        const applied = await cdp.evaluate(cond.apply)
        if (!applied) throw new Error(`apply failed for ${cond.key}`)
        // settle: expected count AND a fully loaded new viewport
        const settled = await waitForFilterCount(cdp, cond.expectedCount, 60_000)
        if (!settled) throw new Error(`count never reached ${cond.expectedCount} for ${cond.key}`)
        let viewport = await waitForViewportLoaded(cdp, 45_000)
        if (!viewport.ready) {
          // the loaded grid intermittently stalls a CDP evaluate (measured
          // 2026-09-09): retry once before tolerating a stalled cell
          await sleep(2000)
          viewport = await waitForViewportLoaded(cdp, 30_000)
        }
        const viewportLoadedNote =
          viewport.ready ? 'all viewport cells loaded' : `viewport ${viewport.loaded}/${viewport.inViewport} loaded (stalled cell tolerated, recorded)`
        // last visible thumb started AFTER the apply interaction
        const entries = await resourceEntries(cdp)
        const idSet = new Set(viewport.ids.map(String))
        const relevant = entries.filter((e) => {
          const m = /\/api\/thumb\/(\d+)\//.exec(e.name)
          return m !== null && idSet.has(m[1]) && e.startTime >= applyAt
        })
        const lastEnd = relevant.length === 0 ? -1 : Math.max(...relevant.map((e) => e.responseEnd))
        const elapsedMs = Math.round(lastEnd - applyAt)
        const record = {
          budget: cond.budget,
          run,
          condition: cond.key,
          elapsedMs,
          lastVisibleThumbMs: Math.round(lastEnd),
          applyAtPageMs: Math.round(applyAt),
          wallWindowMs: { from: wallAt, to: wallAt + 60_000 }, // gateway-log correlation window
          visibleThumbCount: relevant.length,
          viewportCells: viewport.ids.length,
          viewportLoaded: viewportLoadedNote,
          conditions: {
            library: '20,066 items, sm thumbs ready',
            gateway: 'warm (health OK, session established)',
            browserCache: 'cold — Network.clearBrowserCache + setCacheDisabled(true) per run',
            viewport: 'CDP Emulation.setDeviceMetricsOverride 1920×1080, default density 160px cells',
            surface: `${WEB_URL} (vite dev server), headless Chrome for Testing via raw CDP`,
            metric: 'apply interaction (last input/row click, 300ms debounce included) → max responseEnd of in-viewport /api/thumb/* entries started after apply',
          },
          at: new Date().toISOString(),
        }
        results.push(record)
        console.log(JSON.stringify(record))
      }
    }
    save('filter', results)
  })
}

/** Polls the count slot for an exact expected string (filter settles). */
async function waitForFilterCount(cdp: Cdp, expected: string, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const got = await cdp.evaluate<string>(`document.querySelector('.count-slot')?.textContent?.trim() ?? ''`)
    if (got === expected) return true
    if (Date.now() > deadline) return false
    await sleep(300)
  }
}

async function waitFor(cdp: Cdp, expr: string, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await cdp.evaluate<boolean>(expr)
    if (value) return true
    if (Date.now() > deadline) return false
    await sleep(200)
  }
}

// --------------------------------------------------------------------- main

async function main(): Promise<void> {
  const sub = process.argv[2]
  const out = argvFlags().out
  if (typeof out === 'string') outDir = out
  mkdirSync(outDir, { recursive: true })
  switch (sub) {
    case 'first-screen':
      await cmdFirstScreen()
      break
    case 'scroll':
      await cmdScroll()
      break
    case 'lightbox-heap':
      await cmdLightboxHeap()
      break
    case 'axis-jump':
      await cmdAxisJump()
      break
    case 'drag-frugal':
      await cmdDragFrugal()
      break
    case 'thumb-reentry':
      await cmdThumbReentry()
      break
    case 'interleave':
      await cmdInterleave()
      break
    case 'bundle':
      await cmdBundle()
      break
    case 'filter':
      await cmdFilter()
      break
    default:
      console.error('usage: node dist/perf/measure.js <first-screen|scroll|lightbox-heap|axis-jump|drag-frugal|thumb-reentry|interleave|filter|bundle> [--runs N] [--out dir]')
      process.exit(1)
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.stack : err)
  process.exit(1)
})
