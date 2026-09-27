/**
 * PERF measurement CLI (PRD §1.1 / §6.7 — procedures recorded in docs/PERF.md).
 *
 * Subcommands (each = one browser session on the real gateway + NAS):
 *   first-screen   VAL-PERF-001 — cold-cache app load → last visible thumb (3 runs)
 *   scroll         VAL-PERF-002/003 — 2-min scroll + 10 axis drags: longtasks,
 *                  dropped frames, forced-GC heap growth
 *   lightbox-heap  VAL-PERF-004 — open + 30 switches + close → heap ±10MB
 *   axis-jump      VAL-PERF-006 — drag-release at 2018 → thumbs ≤1.5s, no blank flash (3 runs)
 *   drag-frugal    VAL-PERF-008 — zero list starts during 5s drag; complete visible landing pages, concurrency ≤2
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
import { join, resolve } from 'node:path'
import { summarizeScroll, type ScrollSample } from './scroll.js'
import { loadPerfConfig, type PerfConfig } from './config.js'
import { ARM_DRAG_PROBE, INSTALL_LIST_PROBE, assessDrag, type ListRequest } from './drag.js'
import { gzipSync } from 'node:zlib'
import { Cdp, launchChrome, sleep, type ChromeProcess } from './cdp.js'
import { loginGateway, logoutGateway, gatewayHealthy } from './session.js'
import { INSTALL_OBSERVERS, STOP_FRAMES, AUDIT, VIEWPORT_LOADED, scrollScript, scrollToScript, beginMeasurement, MEASUREMENT } from './pagejs.js'

let config: PerfConfig
let WEB_URL: string
let browserCache = 'not started'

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
  if (!(await gatewayHealthy(config.gatewayUrl))) throw new Error('configured gateway /health not OK')
  const chrome = await launchChrome(true)
  try {
    const cdp = await Cdp.connect(chrome.port)
    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')
    await cdp.send('Network.enable')
    const remembered = JSON.stringify({ view: config.activeView, folderViewId: config.fixtures.folderId ?? null, offsets: { timeline: 0, folder: 0 } })
    const source = INSTALL_OBSERVERS + ';' + INSTALL_LIST_PROBE + ';' +
      `localStorage.setItem('synphoneo.session', '1'); localStorage.setItem('synphoneo.remember.v1', ${JSON.stringify(remembered)});` +
      beginMeasurement(initialExpectation(), 'grid', 0)
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source })
    await fn({ cdp, chrome })
    await cdp.close()
  } finally {
    await logoutGateway(config.gatewayUrl) // NAS discipline: never leave a session occupying a slot
    await chrome.close()
  }
}

async function openApp(cdp: Cdp, cookieValue: string, coldCache: boolean): Promise<Viewport> {
  browserCache = coldCache ? 'cold, cache disabled' : 'enabled'
  if (coldCache) {
    await cdp.send('Network.clearBrowserCache')
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true })
  } else {
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: false })
  }
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: config.width,
    height: config.height,
    deviceScaleFactor: 1,
    mobile: false,
  })
  await cdp.send('Network.setCookie', { name: 'spn_session', value: cookieValue, url: WEB_URL })
  let loaded = false
  cdp.on('Page.loadEventFired', () => {
    loaded = true
  })
  await cdp.send('Page.navigate', { url: WEB_URL })
  for (let waited = 0; waited < 10_000 && !loaded; waited += 100) await sleep(100)
  const ready = await waitForViewportLoaded(cdp, 90_000)
  if (!ready.ready) throw new Error('first viewport never fully loaded: ' + JSON.stringify(ready))
  await measurement(cdp)
  return ready
}

interface Viewport {
  ready: boolean; inViewport: number; loaded: number; failed: number; pending: number
  cellPx: number | null; ids: string[]; activeView: string | null; scrollTop: number | null
}
interface ScrollEvidence {
  before: Viewport
  after: Viewport
  moved: number
  sampleIntervalMs: number
  samples: ScrollSample[]
}
interface Measurement {
  origin: number; feedbackMs: number | null; firstPreviewMs: number | null
  visible90Ms: number | null; fullVisibleMs: number | null; fullQualityMs: number | null
  latest: Viewport
}
function initialExpectation(): string {
  const f = config.fixtures
  const ids = f.initialIds ? ` && ${JSON.stringify(f.initialIds)}.every(id => info.ids.includes(id))` : ''
  return `info.activeView === ${JSON.stringify(config.activeView)} && document.querySelector(${JSON.stringify(config.activeView === 'timeline' ? '.count-slot' : '.folder-toolbar-count')})?.textContent?.trim() === ${JSON.stringify(f.totalCount)}${ids}`
}
async function measurement(cdp: Cdp, timeoutMs = 90_000, quality = false): Promise<Measurement> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const info = JSON.parse(await cdp.evaluate<string>(MEASUREMENT)) as Measurement
    if ((quality ? info.fullQualityMs : info.fullVisibleMs) !== null) return info
    if (Date.now() >= deadline) throw new Error('visible readiness timed out: ' + JSON.stringify(info))
    await sleep(25)
  }
}
async function waitForViewportLoaded(cdp: Cdp, timeoutMs: number): Promise<Viewport> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const info = JSON.parse(await cdp.evaluate<string>(VIEWPORT_LOADED)) as Viewport
    if (info.ready) return info
    if (Date.now() > deadline) throw new Error('viewport did not decode/paint: ' + JSON.stringify(info))
    await sleep(50)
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

function thumbEntriesFor(entries: ResEntry[], ids: string[]): ResEntry[] {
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
  writeFileSync(path, JSON.stringify({ campaign: config, browserCache, at: new Date().toISOString(), data }, null, 2))
  console.log(`saved ${path}`)
  return path
}

/** Axis drag via raw CDP mouse events (real pointer events → the app's drag path). */
async function axisDrag(
  cdp: Cdp,
  opts: { startYFrac: number; endYFrac: number; moveMs?: number; steps?: number },
): Promise<{ releaseAt: number }> {
  const track = await cdp.evaluate<{ top: number; height: number; x: number }>(
    `(() => { const r = document.querySelector('.axis-track').getBoundingClientRect(); return { top: r.top, height: r.height, x: r.left + r.width / 2 } })()`,
  )
  const yFor = (frac: number) => track.top + frac * track.height
  const startY = yFor(opts.startYFrac)
  const endY = yFor(opts.endYFrac)
  const moveMs = opts.moveMs ?? 350
  const steps = opts.steps ?? 18
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: track.x, y: startY })
  await sleep(120) // hover expansion settles
  await cdp.send('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x: track.x,
    y: startY,
    button: 'left',
    buttons: 1,
    clickCount: 1,
  })
  await sleep(60)
  const dt = moveMs / steps
  for (let i = 1; i <= steps; i++) {
    const y = startY + ((endY - startY) * i) / steps
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: track.x, y, buttons: 1 })
    await sleep(dt)
  }
  const releaseAt = await cdp.evaluate<number>(`performance.now()`)
  await cdp.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x: track.x,
    y: endY,
    button: 'left',
    buttons: 1,
    clickCount: 1,
  })
  // Mark the release time on the page clock (VAL-PERF-006 timing origin).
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
    const session = await loginGateway(config.gatewayUrl)
    const results = []
    for (let run = 1; run <= runs; run++) {
      const { ids, cellPx } = await openApp(cdp, session.cookieValue, true)
      const entries = await resourceEntries(cdp)
      const visible = thumbEntriesFor(entries, ids)
      const timing = await measurement(cdp)
      const lastEnd = visible.length === 0 ? null : Math.max(...visible.map((e) => e.responseEnd))
      await bestEffortShot(cdp, join(outDir, `first-screen-run${run}.png`))
      const record = {
        budget: 'first-screen ≤1.5s (VAL-PERF-001)',
        run,
        networkLastVisibleThumbMs: lastEnd,
        timing,
        visibleThumbCount: visible.length,
        viewportCells: ids.length,
        cellPx,
        conditions: {
          library: config.library,
          gateway: config.gatewayCache,
          browserCache: 'cold — Network.clearBrowserCache + setCacheDisabled(true) before load',
          viewport: `${config.width}×${config.height}`,
          surface: `${WEB_URL} (configured deployment), headless Chrome for Testing via raw CDP`,
          metric: 'successful decode + paint opportunity; network responseEnd recorded separately',
        },
        at: new Date().toISOString(),
      }
      results.push(record)
      save(`first-screen-run${run}`, record)
      console.log(JSON.stringify(record))
    }
    save('first-screen', results)
  })
}

async function cmdScroll(): Promise<void> {
  await withBrowser(async ({ cdp }) => {
    const session = await loginGateway(config.gatewayUrl)
    const { ids } = await openApp(cdp, session.cookieValue, true)
    await cdp.evaluate(INSTALL_OBSERVERS)
    const heapStart = await forcedGc(cdp)
    const wallStart = Date.now()
    console.log(`scroll session starts ${new Date(wallStart).toISOString()}; baseline heap ${heapStart.usedSize}`)

    // Phase 1: 120 s steady programmatic scroll (~1200 px/s covers ~144k px ≈ years 2026→2021).
    // The rAF scroll loop runs INSIDE the page and resolves after 120s —
    // give it a command timeout that fits (default 30s would abort it).
    const scrollPromise = cdp.evaluate(scrollScript(1200, 120), 150_000)
    // Phase 2 (interleaved): 10 fast axis drags while the scroll loop runs.
    const y2018 = await yearFraction(cdp, config.fixtures.axisYear)
    const y2023 = await yearFraction(cdp, config.fixtures.recentYear)
    const y2021 = await yearFraction(cdp, config.fixtures.middleYear)
    const dragPlan = [0.02, y2023, 0.1, y2021, 0.05, y2018, 0.15, 0.3, 0.22, 0.4]
    for (const target of dragPlan) {
      await sleep(2500)
      await axisDrag(cdp, { startYFrac: 0.5, endYFrac: target, moveMs: 300, steps: 15 })
    }
    const scrollEvidence = await scrollPromise as ScrollEvidence
    const finalViewport = await waitForViewportLoaded(cdp, 60_000)
    if (JSON.stringify(scrollEvidence.before.ids) === JSON.stringify(finalViewport.ids)) throw new Error('scroll ended with unchanged visible item IDs')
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
      scrollEvidence,
      visibleContent: summarizeScroll(scrollEvidence.samples),
      finalViewport,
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
        library: config.library,
        viewport: `${config.width}×${config.height}`,
        scroll: 'rAF-driven ~1200 px/s on the active scroll pane; 10 fast axis drags (raw CDP mouse) interleaved',
        surface: `${WEB_URL} (configured deployment), headless Chrome for Testing via raw CDP`,
      },
      at: new Date().toISOString(),
    }
    save(`scroll-${wallStart}`, record)
    console.log(JSON.stringify(record, null, 2))
  })
}

async function cmdLightboxHeap(): Promise<void> {
  await withBrowser(async ({ cdp }) => {
    const session = await loginGateway(config.gatewayUrl)
    await openApp(cdp, session.cookieValue, true)
    const pre = await forcedGc(cdp)
    await cdp.evaluate(beginMeasurement("!!document.querySelector('.lightbox')", 'lightbox'))
    await cdp.evaluate(`window.__spnProbe.cells()[0].click()`)
    const openTiming = await measurement(cdp, 60_000, true)
    let open = false
    for (let i = 0; i < 50 && !open; i++) {
      open = await cdp.evaluate<boolean>(`document.querySelector('.lightbox') !== null`)
      if (!open) await sleep(100)
    }
    if (!open) throw new Error('lightbox did not open')
    const initialSource = await cdp.evaluate<string>(`document.querySelector('.lightbox-img-xl')?.currentSrc ?? ''`)
    await cdp.evaluate(beginMeasurement(`!!document.querySelector('.lightbox-img-xl') && document.querySelector('.lightbox-img-xl').currentSrc !== ${JSON.stringify(initialSource)}`, 'lightbox'))
    await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 })
    const nextTiming = await measurement(cdp, 60_000, true)
    const keyPresses = [1]
    for (let i = 1; i < 30; i++) {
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
      openTiming,
      nextTiming,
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
        library: config.library,
        viewport: `${config.width}×${config.height}`,
        keys: '30 × ArrowRight @40ms + Escape via CDP Input.dispatchKeyEvent',
        surface: `${WEB_URL} (configured deployment), headless Chrome for Testing via raw CDP`,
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
    const session = await loginGateway(config.gatewayUrl)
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
      const y2018 = await yearFraction(cdp, config.fixtures.axisYear)
      const { releaseAt } = await axisDrag(cdp, { startYFrac: 0.5, endYFrac: y2018, moveMs: 320, steps: 16 })
      await cdp.evaluate(beginMeasurement(`${JSON.stringify(config.fixtures.axisIds)}.every(id => info.ids.includes(id)) && window.__spnProbe.cells().some(c => Number(c.closest('.month-section')?.dataset.year) === ${config.fixtures.axisYear})`, 'grid', releaseAt))
      // Blank-flash sampling: rapid DOM-state frames through the 1.5s window
      // (captureScreenshot hangs on the loaded grid — DOM counts ARE the
      // frame evidence; each sample proves placeholder-or-image cells persist).
      const samples = []
      const t0Wall = Date.now()
      while (Date.now() - t0Wall < 1600) {
        const s = await cdp.evaluate<{ cells: number; placeholders: number; sections: number }>(`(() => {
          const cells = window.__spnProbe.cells().length
          const placeholders = window.__spnProbe.pane().querySelectorAll('.grid-cell.is-placeholder').length
          const sections = window.__spnProbe.pane().querySelectorAll('.month-section').length
          return { cells, placeholders, sections }
        })()`)
        samples.push({ tMs: Date.now() - t0Wall, ...s })
        await sleep(80)
      }
      const ready = await waitForViewportLoaded(cdp, 20_000)
      const entries = await resourceEntries(cdp)
      const visible = thumbEntriesFor(entries, ready.ids)
      const postRelease = visible.filter((e) => e.startTime >= releaseAt)
      const timing = await measurement(cdp, 20_000)
      const lastEnd = postRelease.length === 0 ? null : Math.max(...postRelease.map((e) => e.responseEnd))
      const landingMs = timing.fullVisibleMs
      const auditRaw = await cdp.evaluate<string>(AUDIT)
      const record = {
        budget: `axis jump to ${config.fixtures.axisYear} ≤1.5s, no blank flash (VAL-PERF-006)`,
        run,
        landingMs,
        timing,
        networkLastVisibleThumbMs: lastEnd,
        postReleaseThumbCount: postRelease.length,
        blankFlashSamples: samples,
        blankFlash: samples.some((s) => s.cells === 0),
        sampleCount: samples.length,
        landingAudit: JSON.parse(auditRaw),
        conditions: {
          library: config.library,
          viewport: `${config.width}×${config.height}`,
          drag: `raw CDP mouse drag, released on year ${config.fixtures.axisYear}`,
          metric: 'successful decode + paint opportunity; network responseEnd recorded separately',
          surface: `${WEB_URL} (configured deployment), headless Chrome for Testing via raw CDP`,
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
    const session = await loginGateway(config.gatewayUrl)
    await openApp(cdp, session.cookieValue, true)
    // Establish an idle baseline, including boot facets/overscan. Existing work
    // still contributes to concurrency if it overlaps the measured interval.
    const idle = await waitFor(cdp, `window.__spnLists.every(r => r.end !== null)`, 30_000)
    if (!idle) throw new Error('metadata did not become idle before axis drag')
    await cdp.evaluate(ARM_DRAG_PROBE)
    const wallStart = Date.now()
    const track = await cdp.evaluate<{ top: number; height: number; x: number }>(
      `(() => { const r = document.querySelector('.axis-track').getBoundingClientRect(); return { top: r.top, height: r.height, x: r.left + r.width / 2 } })()`,
    )
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: track.x, y: track.top + track.height * 0.2 })
    await sleep(120)
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mousePressed', x: track.x, y: track.top + track.height * 0.2,
      button: 'left', buttons: 1, clickCount: 1,
    })
    let frac = 0.2
    let dir = 1
    const moveStart = Date.now()
    while (Date.now() - moveStart < 5000) {
      frac += dir * 0.03
      if (frac > 0.97) { frac = 0.97; dir = -1 }
      if (frac < 0.03) { frac = 0.03; dir = 1 }
      await cdp.send('Input.dispatchMouseEvent', {
        type: 'mouseMoved', x: track.x, y: track.top + frac * track.height, buttons: 1,
      })
      await sleep(30)
    }
    // End at a known fixture landing rather than a wall-clock-dependent sweep
    // position. No input is dispatched after this release.
    const target = await yearFraction(cdp, config.fixtures.axisYear)
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved', x: track.x, y: track.top + target * track.height, buttons: 1,
    })
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased', x: track.x, y: track.top + target * track.height,
      button: 'left', buttons: 0, clickCount: 1,
    })
    if (!await waitFor(cdp, `window.__spnDrag.landing !== null`, 5000)) throw new Error('drag pointer boundaries were not observed')
    const drag = await cdp.evaluate<{
      start: number | null; release: number | null; scrollTop: number
      landing: Array<{ id: string | null; offset: number | null; missing: boolean }>
    }>('window.__spnDrag')
    if (drag.start === null || drag.release === null) throw new Error('drag pointer boundaries missing')
    if (!drag.landing.length || drag.landing.some(c => c.offset === null)) throw new Error('cannot identify all visible landing offsets')
    const visibleOffsets = drag.landing.map(c => c.offset!)
    const missingOffsets = drag.landing.filter(c => c.missing).map(c => c.offset!)
    const expected = `${JSON.stringify(config.fixtures.axisIds)}.every(id => info.ids.includes(id)) &&
      JSON.stringify(window.__spnProbe.cells().map(c => c.dataset.offset !== undefined ? Number(c.dataset.offset) : window.__spnAssetOffsets.get(c.dataset.assetId) ?? null)) === ${JSON.stringify(JSON.stringify(visibleOffsets))}`
    await cdp.evaluate(beginMeasurement(expected, 'grid', drag.release))
    let timing: Measurement | null = null
    let readinessError: string | null = null
    try { timing = await measurement(cdp, 60_000) } catch (error) {
      readinessError = error instanceof Error ? error.message : String(error)
    }
    // Bounded tail makes the deferred overscan turn visible in the artifact.
    await sleep(1000)
    const end = await cdp.evaluate<number>('performance.now()')
    const finalViewport = JSON.parse(await cdp.evaluate<string>(VIEWPORT_LOADED)) as Viewport
    const requests = await cdp.evaluate<ListRequest[]>('window.__spnLists')
    const assessment = assessDrag({
      dragStart: drag.start, releaseAt: drag.release, end, visibleOffsets, missingOffsets,
      ready: timing !== null && finalViewport.ready,
      identityMatches: config.fixtures.axisIds.every(id => finalViewport.ids.includes(id)),
      stableLanding: finalViewport.scrollTop === drag.scrollTop,
      requests,
    })
    const record = {
      budget: 'zero list starts during axis drag; each missing visible page completes once after release without another gesture; aggregate browser list concurrency ≤2 (VAL-PERF-008)',
      dragSeconds: (drag.release - drag.start) / 1000,
      dragStartPageMs: drag.start, releaseAtPageMs: drag.release, endPageMs: end,
      landing: drag.landing, finalViewport, timing, readinessError, assessment,
      gatewayLogWindow: { start: wallStart, end: Date.now() },
      conditions: {
        library: config.library,
        viewport: `${config.width}×${config.height}`,
        drag: `5s full-rail sweep, release at configured year ${config.fixtures.axisYear}; no subsequent gesture`,
        metric: 'fetch starts, POST page ranges, successful metadata responses, and visible decode/paint completion',
        concurrency: 'all browser list/bucket/count/facet/folder fetches; verify aggregate NAS concurrency ≤2 independently in gateway logs',
        overscan: 'separately reported; may overlap visible responses only after every missing visible page has been admitted',
        surface: WEB_URL,
      },
      at: new Date().toISOString(),
    }
    save(`drag-frugal-${wallStart}`, record)
    console.log(JSON.stringify(record, null, 2))
    if (!assessment.pass) throw new Error('axis drag acceptance failed; see drag-frugal artifact')
  })
}

async function cmdThumbReentry(): Promise<void> {
  await withBrowser(async ({ cdp }) => {
    const session = await loginGateway(config.gatewayUrl)
    await cdp.send('Network.clearBrowserCache')
    const regionA = await openApp(cdp, session.cookieValue, false)
    await sleep(1500) // let the ±1 prefetch band settle so entries stabilize

    const regionAUrls = new Set(thumbEntriesFor(await resourceEntries(cdp), regionA.ids).map(e => e.name))
    // Traverse to the configured distant region.
    await cdp.evaluate(scrollToScript(config.fixtures.reentryScrollTop))
    await sleep(4000) // settle + region B fetch
    const regionB = await waitForViewportLoaded(cdp, 60_000)
    if (JSON.stringify(regionA.ids) === JSON.stringify(regionB.ids)) throw new Error('region B did not change visible IDs')

    // Back to region A. The window spans the scroll-back + full re-fill + a
    // 3s tail so the shell-side gateway-log reduction has a real window.
    const wallReentryStart = Date.now()
    const reentryAt = await cdp.evaluate<number>(beginMeasurement(`JSON.stringify(info.ids) === ${JSON.stringify(JSON.stringify(regionA.ids))}`))
    await cdp.evaluate(scrollToScript(regionA.scrollTop ?? 0))
    const back = await waitForViewportLoaded(cdp, 60_000)
    const timing = await measurement(cdp, 60_000)
    const wallReentryEnd = Date.now()
    await sleep(3000)
    const entries = await resourceEntries(cdp)
    // Memory-cache hits do NOT create a new resource entry (measured on this
    // box 2026-09-09), so the re-entry signal is: NO new entries for region A
    // URLs after the first load + zero matching gateway requests (counted
    // shell-side from gatewayLogWindow). transferSize stays for reference.
    const reEntryEntries = entries.filter((e) => regionAUrls.has(e.name) && e.startTime >= reentryAt)
    const misses = reEntryEntries.filter((e) => e.transferSize > 0)
    await bestEffortShot(cdp, join(outDir, 'thumb-reentry.png'))
    const record = {
      budget: 're-viewed region served from HTTP cache, zero new NAS thumb calls (VAL-PERF-012)',
      regionAUrls: regionAUrls.size,
      reEntryResourceEntries: reEntryEntries.length,
      reEntryNetworkFetches: misses.length,
      misses: misses.map((e) => ({ url: e.name.slice(0, 90), transferSize: e.transferSize })),
      reentryLoaded: back.ready,
      reentryFillMs: timing.fullVisibleMs,
      reentryAtPageMs: reentryAt,
      timing,
      regionBProbe: regionB,
      gatewayLogWindow: { start: wallReentryStart, end: wallReentryEnd + 3000 },
      headerCheck: 'not measured by this runner',
      conditions: {
        library: config.library,
        sequence: `region A → scrollTop ${config.fixtures.reentryScrollTop} → original position; browser network entries and external gateway logs must be assessed separately`,
        surface: `${WEB_URL} (configured deployment), headless Chrome for Testing via raw CDP`,
      },
      at: new Date().toISOString(),
    }
    save(`thumb-reentry-${wallReentryStart}`, record)
    console.log(JSON.stringify(record, null, 2))
  })
}

async function cmdInterleave(): Promise<void> {
  await withBrowser(async ({ cdp }) => {
    const session = await loginGateway(config.gatewayUrl)
    await openApp(cdp, session.cookieValue, true)
    await cdp.evaluate(INSTALL_OBSERVERS)
    const wallStart = Date.now()
    const audits: Array<{ phase: string; audit: unknown }> = []
    const scrollBursts: Array<ScrollEvidence & { visibleContent: ReturnType<typeof summarizeScroll> }> = []
    async function scrollBurst(seconds: number): Promise<void> {
      const evidence = await cdp.evaluate<ScrollEvidence>(scrollScript(1200, seconds))
      scrollBursts.push({ ...evidence, visibleContent: summarizeScroll(evidence.samples) })
    }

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
    await scrollBurst(20)
    const y2023 = await yearFraction(cdp, config.fixtures.recentYear)
    await axisDrag(cdp, { startYFrac: 0.5, endYFrac: y2023, moveMs: 350, steps: 18 })
    await audit(`drag-${config.fixtures.recentYear}`)

    // Scroll burst 2, drag to 2021.
    await scrollBurst(15)
    const y2021 = await yearFraction(cdp, config.fixtures.middleYear)
    await axisDrag(cdp, { startYFrac: 0.5, endYFrac: y2021, moveMs: 350, steps: 18 })
    await audit(`drag-${config.fixtures.middleYear}`)

    // Density switch mid-journey (160 → 240): the keep-top-item invariant.
    const beforeSwitch = await cdp.evaluate<string>(AUDIT)
    await cdp.evaluate(`document.querySelector('.density-switch').click()`)
    await audit('density-240')

    // Scroll burst 3 (density 240), drag to 2018.
    await scrollBurst(15)
    const y2018 = await yearFraction(cdp, config.fixtures.axisYear)
    await axisDrag(cdp, { startYFrac: 0.5, endYFrac: y2018, moveMs: 350, steps: 18 })
    await audit(`drag-${config.fixtures.axisYear}`)

    // Final steady scroll + at-rest invariants (audit waits for full load).
    await scrollBurst(20)
    await audit('final-rest', true)

    const longtasks = await cdp.evaluate<Array<{ duration: number }>>('window.__longtasks')
    const frames = await cdp.evaluate<number[]>('window.__frames')
    await cdp.evaluate<string>(STOP_FRAMES)
    const record = {
      budget: 'robustness interleave — scroll × axis drag × density switch over 2 minutes (VAL-CROSS-011)',
      wallSeconds: Math.round((Date.now() - wallStart) / 1000),
      audits,
      scrollBursts,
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
        library: config.library,
        journey: '20s+15s+15s+20s scroll bursts, configured year landings, and one density switch',
        surface: `${WEB_URL} (configured deployment), headless Chrome for Testing via raw CDP`,
      },
      at: new Date().toISOString(),
    }
    save(`interleave-${wallStart}`, record)
    console.log(JSON.stringify(record, null, 2))
  })
}

async function cmdBundle(): Promise<void> {
  const distDir = resolve(String(argvFlags().dist ?? '../web/dist'))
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
 * Measured like VAL-PERF-001 (successful decode plus a paint opportunity), but the origin is the apply interaction (the last input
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
    const session = await loginGateway(config.gatewayUrl)
    const conditions = [
      {
        key: 'date',
        expectedIds: config.fixtures.dateIds,
        budget: `VAL-PERF-005 filter response ≤2s — ${config.fixtures.dateFrom} to ${config.fixtures.dateTo}`,
        expectedCount: config.fixtures.dateCount,
        // open popover, fill the manual range inputs (last input change = apply)
        prepare: `(() => { const b = [...document.querySelectorAll('.filter-chip-button')].find(b => b.textContent.trim() === '日期'); if (!b) return false; b.click(); return true })()`,
        wait: `!!document.querySelector('input[aria-label="开始日期"]')`,
        apply: `(() => {
          const set = (el, v) => { const s = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set; s.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })) }
          const f = document.querySelector('input[aria-label="开始日期"]'); const t = document.querySelector('input[aria-label="结束日期"]')
          if (!f || !t) return false
          set(f, ${JSON.stringify(config.fixtures.dateFrom)}); set(t, ${JSON.stringify(config.fixtures.dateTo)})
          return true
        })()`,
      },
      {
        key: 'camera',
        expectedIds: config.fixtures.cameraIds,
        budget: `VAL-PERF-005 filter response ≤2s — camera ${config.fixtures.camera}`,
        expectedCount: config.fixtures.cameraCount,
        prepare: `(() => { const b = [...document.querySelectorAll('.filter-chip-button')].find(b => b.textContent.trim() === '相机'); if (!b) return false; b.click(); return true })()`,
        wait: `[...document.querySelectorAll('.filter-row-name')].some(r => r.textContent === ${JSON.stringify(config.fixtures.camera)})`,
        apply: `(() => { const r = [...document.querySelectorAll('.filter-row')].find(r => r.querySelector('.filter-row-name')?.textContent === ${JSON.stringify(config.fixtures.camera)}); if (!r) return false; r.click(); return true })()`,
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
        await cdp.evaluate(`(() => { const el = window.__spnProbe.pane(); if (el) el.scrollTop = 0 })()`)
        const countBefore = await waitForFilterCount(cdp, config.fixtures.totalCount, 40_000)
        if (!countBefore) throw new Error('unfiltered count never settled before condition ' + cond.key)

        const opened = await cdp.evaluate(cond.prepare)
        if (!opened) throw new Error(`failed to open popover for ${cond.key}`)
        const ready = await waitFor(cdp, cond.wait, 30_000)
        if (!ready) throw new Error(`popover never ready for ${cond.key}`)
        // apply interaction: mark time, then dispatch
        const applyAt = await cdp.evaluate<number>(beginMeasurement(`document.querySelector('.count-slot')?.textContent?.trim() === ${JSON.stringify(cond.expectedCount)} && ${JSON.stringify(cond.expectedIds)}.every(id => info.ids.includes(id))`))
        const wallAt = Date.now()
        const applied = await cdp.evaluate(cond.apply)
        if (!applied) throw new Error(`apply failed for ${cond.key}`)
        // settle: expected count AND a fully loaded new viewport
        const settled = await waitForFilterCount(cdp, cond.expectedCount, 60_000)
        if (!settled) throw new Error(`count never reached ${cond.expectedCount} for ${cond.key}`)
        const viewport = await waitForViewportLoaded(cdp, 45_000)
        const timing = await measurement(cdp, 45_000)
        const viewportLoadedNote = 'all visible photos decoded with a paint opportunity'
        // last visible thumb started AFTER the apply interaction
        const entries = await resourceEntries(cdp)
        const idSet = new Set(viewport.ids.map(String))
        const relevant = entries.filter((e) => {
          const m = /\/api\/thumb\/(\d+)\//.exec(e.name)
          return m !== null && idSet.has(m[1]) && e.startTime >= applyAt
        })
        const lastEnd = relevant.length === 0 ? null : Math.max(...relevant.map((e) => e.responseEnd))
        const elapsedMs = timing.fullVisibleMs
        const record = {
          budget: cond.budget,
          run,
          condition: cond.key,
          elapsedMs,
          networkLastVisibleThumbMs: lastEnd,
          timing,
          applyAtPageMs: Math.round(applyAt),
          wallWindowMs: { from: wallAt, to: Date.now() }, // gateway-log correlation window
          visibleThumbCount: relevant.length,
          viewportCells: viewport.ids.length,
          viewportLoaded: viewportLoadedNote,
          conditions: {
            library: config.library,
            gateway: config.gatewayCache,
            browserCache: 'cold — Network.clearBrowserCache + setCacheDisabled(true) per run',
            viewport: `${config.width}×${config.height}`,
            surface: `${WEB_URL} (configured deployment), headless Chrome for Testing via raw CDP`,
            metric: 'successful decode + paint opportunity; network responseEnd recorded separately',
          },
          at: new Date().toISOString(),
        }
        results.push(record)
        save(`filter-${cond.key}-run${run}`, record)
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
  config = loadPerfConfig(typeof argvFlags().config === 'string' ? String(argvFlags().config) : undefined)
  WEB_URL = config.webUrl
  if (config.activeView !== 'timeline' && ['axis-jump', 'drag-frugal', 'scroll', 'interleave', 'filter'].includes(sub ?? '')) throw new Error('this journey requires activeView timeline')
  const runs = Number(argvFlags().runs ?? 3)
  if (!Number.isInteger(runs) || runs <= 0) throw new Error('--runs must be a positive integer')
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
      console.error('usage: node dist/perf/measure.js <first-screen|scroll|lightbox-heap|axis-jump|drag-frugal|thumb-reentry|interleave|filter|bundle> --config campaign.json [--runs N] [--out dir] [--dist web/dist]')
      process.exit(1)
  }
}

main().catch((err: unknown) => {
  if (config) save(`failed-${process.argv[2]}-${Date.now()}`, { error: err instanceof Error ? err.message : String(err) })
  console.error(err instanceof Error ? err.stack : err)
  process.exit(1)
})
