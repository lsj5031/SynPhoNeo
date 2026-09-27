/**
 * Page-side JavaScript snippets injected via Runtime.evaluate for the PERF
 * runs. Each export is a source string (injected, not imported) so everything
 * runs inside the measurement browser (PRD §6.7 measurement standard).
 */

/** Shared browser helpers. Hidden retained views never participate. */
export const PAGE_HELPERS = `
(() => {
  if (window.__spnProbe) return
  const visible = (el) => !!el && !el.closest('.is-hidden, [hidden]') &&
    getComputedStyle(el).visibility !== 'hidden' && el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0
  const pane = () => [...document.querySelectorAll('.timeline-pane, .folder-grid-pane')].find(visible)
  const cells = () => {
    const area = pane()
    if (!area) return []
    const a = area.getBoundingClientRect()
    return [...area.querySelectorAll('.grid-cell')].filter(c => {
      const r = c.getBoundingClientRect()
      return r.width > 0 && r.height > 0 && r.bottom > a.top && r.top < a.bottom && r.right > a.left && r.left < a.right
    })
  }
  const decoded = new WeakMap()
  const imageState = (img) => {
    if (!img || !img.complete) return 'pending'
    if (!img.naturalWidth) return 'failed'
    const src = img.currentSrc || img.src
    let state = decoded.get(img)
    if (!state || state.src !== src) {
      state = { src, status: 'pending' }
      decoded.set(img, state)
      img.decode().then(() => {
        requestAnimationFrame(() => requestAnimationFrame(() => {
          if ((img.currentSrc || img.src) === src) state.status = 'ready'
        }))
      }, () => { state.status = 'failed' })
    }
    return state.status
  }
  const snapshot = () => {
    const area = pane(), list = cells()
    let loaded = 0, failed = 0
    for (const c of list) {
      const img = c.querySelector('img')
      const state = c.querySelector('.cell-broken') ? 'failed' : imageState(img)
      if (state === 'ready' && visible(img)) loaded++
      if (state === 'failed') failed++
    }
    return { ready: list.length > 0 && loaded === list.length, inViewport: list.length,
      loaded, failed, pending: list.length - loaded - failed,
      ids: list.map(c => c.dataset.assetId).filter(Boolean),
      cellPx: list[0]?.getBoundingClientRect().width ?? null,
      activeView: area?.classList.contains('timeline-pane') ? 'timeline' : area ? 'folder' : null,
      scrollTop: area?.scrollTop ?? null }
  }
  const begin = (expected, mode = 'grid', origin = performance.now()) => {
    const m = { origin, feedbackMs: null, firstPreviewMs: null, visible90Ms: null,
      fullVisibleMs: null, fullQualityMs: null, latest: null }
    window.__spnMeasurement = m
    const feedback = (info) => JSON.stringify([info.scrollTop, info.ids, document.querySelector('.chip-bar')?.textContent, document.querySelector('.count-slot')?.textContent, !!document.querySelector('.lightbox')])
    const before = feedback(snapshot())
    const tick = () => {
      if (window.__spnMeasurement !== m) return
      const elapsed = performance.now() - origin
      const info = snapshot()
      m.latest = info
      if (m.feedbackMs === null && (feedback(info) !== before || (origin === 0 && info.activeView))) m.feedbackMs = elapsed
      if (expected(info)) {
        if (mode === 'lightbox') {
          const box = document.querySelector('.lightbox')
          const images = box ? [...box.querySelectorAll('.lightbox-img-sm, .lightbox-img-xl')] : []
          const ready = images.filter(img => imageState(img) === 'ready' && visible(img))
          if (ready.length && m.firstPreviewMs === null) m.firstPreviewMs = elapsed
          if (ready.some(img => img.classList.contains('lightbox-img-xl')) && m.fullQualityMs === null) m.fullQualityMs = elapsed
        } else {
          if (info.loaded > 0 && m.firstPreviewMs === null) m.firstPreviewMs = elapsed
          if (info.inViewport > 0 && info.loaded / info.inViewport >= 0.9 && m.visible90Ms === null) m.visible90Ms = elapsed
          if (info.ready && m.fullVisibleMs === null) m.fullVisibleMs = elapsed
        }
      }
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(() => requestAnimationFrame(tick))
    return origin
  }
  window.__spnProbe = { pane, cells, snapshot, begin }
})();
`

/** Starts before the action, recording cached and network-backed readiness alike. */
export function beginMeasurement(expected = 'true', mode = 'grid', origin?: number): string {
  return `window.__spnProbe.begin((info) => (${expected}), ${JSON.stringify(mode)}${origin === undefined ? '' : `, ${origin}`})`
}

export const MEASUREMENT = `JSON.stringify(window.__spnMeasurement)`

/** Longtask + resource observers + rAF frame monitor. Idempotent. */
export const INSTALL_OBSERVERS = PAGE_HELPERS + `
(() => {
  if (window.__spnPerf) { window.__longtasks = []; window.__frames = []; window.__frameStart = null; return 'already' }
  window.__spnPerf = true
  window.__longtasks = []
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) window.__longtasks.push({ start: e.startTime, duration: e.duration, name: e.name })
    }).observe({ entryTypes: ['longtask'] })
  } catch (e) { window.__longtaskUnsupported = String(e) }
  window.__res = performance.getEntriesByType('resource').map(simplify)
  window.__resObserverInstalled = true
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) window.__res.push(simplify(e))
    }).observe({ entryTypes: ['resource'] })
  } catch (e) { /* resource entries still available via getEntriesByType */ }
  function simplify(e) {
    return { name: e.name, startTime: e.startTime, responseEnd: e.responseEnd, transferSize: e.transferSize, duration: e.duration }
  }
  window.__frames = []
  window.__frameStart = null
  window.__stopFrames = false
  const loop = (t) => {
    if (window.__stopFrames) return
    if (window.__frameStart !== null) window.__frames.push(t - window.__frameStart)
    window.__frameStart = t
    requestAnimationFrame(loop)
  }
  requestAnimationFrame(loop)
  return 'installed'
})()
`

export const STOP_FRAMES = `window.__stopFrames = true; 'ok'`

/** Reject a no-op rather than reporting smooth frames from a stationary pane. */
export function scrollScript(speedPxSec: number, durationSec: number): string {
  if (!Number.isFinite(speedPxSec) || !Number.isFinite(durationSec) || durationSec <= 0) throw new Error('invalid scroll parameters')
  return `
(() => new Promise((resolve, reject) => {
  const el = window.__spnProbe.pane()
  if (!el) { reject(new Error('no active scroll pane')); return }
  const before = window.__spnProbe.snapshot()
  if (!before.ids.length) { reject(new Error('scroll requires initial visible item IDs')); return }
  // Stop the previous interaction probe: its per-frame decode scan would
  // otherwise defeat this scroll sampler's bounded cadence.
  window.__spnMeasurement = null
  let last = performance.now(), moved = 0
  const elapsedStart = last
  const samples = []
  const sample = (info = window.__spnProbe.snapshot()) => {
    const ratio = value => info.inViewport > 0 ? value / info.inViewport : null
    samples.push({ atMs: performance.now() - elapsedStart, inViewport: info.inViewport,
      loaded: info.loaded, pending: info.pending, failed: info.failed,
      loadedRatio: ratio(info.loaded), pendingRatio: ratio(info.pending), failedRatio: ratio(info.failed),
      axisDragging: document.querySelector('.axis.is-dragging') !== null })
  }
  sample(before)
  const sampleTimer = setInterval(sample, 100)
  const step = (t) => {
    const old = el.scrollTop
    el.scrollTop += ${speedPxSec} * (t - last) / 1000
    moved += Math.abs(el.scrollTop - old)
    last = t
    if ((t - elapsedStart) / 1000 >= ${durationSec}) {
      clearInterval(sampleTimer)
      const after = window.__spnProbe.snapshot()
      sample(after)
      if (moved < 1) { reject(new Error('no-op scroll: no displacement')); return }
      if (before.ids.length && after.ids.length && JSON.stringify(before.ids) === JSON.stringify(after.ids)) {
        reject(new Error('scroll did not change visible item IDs')); return
      }
      resolve({ before, after, moved, sampleIntervalMs: 100, samples }); return
    }
    requestAnimationFrame(step)
  }
  requestAnimationFrame(step)
}))()`
}

export function scrollToScript(top: number): string {
  if (!Number.isFinite(top)) throw new Error('invalid scroll target')
  return `(() => {
    const el = window.__spnProbe.pane()
    if (!el) throw new Error('no active scroll pane')
    const before = el.scrollTop
    el.scrollTop = ${top}
    if (Math.abs(el.scrollTop - before) < 1) throw new Error('no-op scroll: no displacement')
    return { before, after: el.scrollTop, at: performance.now() }
  })()`
}

/**
 * Alignment / at-rest audit (VAL-CROSS-011):
 * - every visible cell's filename month matches its month-section header
 * - axis current-year highlight matches the top visible cell's year
 * - at rest, visible cells are loaded (img complete) — no frozen placeholders
 * - fully-visible small sections render exactly data-count cells
 */
export const AUDIT = `
(() => {
  const area = window.__spnProbe.pane()
  const top = area ? area.scrollTop : 0
  const vh = area ? area.clientHeight : 0
  const areaRect = area ? area.getBoundingClientRect() : { top: 0, bottom: 0, left: 0, right: 0 }
  const readiness = window.__spnProbe.snapshot()
  const out = { readiness, sections: [], topCell: null, axisCurrent: null, misaligned: [], unloadedVisible: 0, failedVisible: 0, placeholdersVisible: 0, smallSectionMismatches: [], cellPx: null }
  // Fixture filenames are IMG_YYYYMMDD_HHMMSS.jpg (date embedded, not
  // anchored) — match the first date-like run anywhere in the alt.
  const monthRe = /(\\d{4})(\\d{2})(\\d{2})/
  const cells = window.__spnProbe.cells()
  let topCellY = Infinity
  for (const cell of cells) {
    const rect = cell.getBoundingClientRect()
    if (rect.bottom < areaRect.top || rect.top > areaRect.bottom) continue
    const sec = cell.closest('.month-section')
    if (!sec) continue
    const img = cell.querySelector('img')
    const broken = cell.querySelector('.cell-broken') !== null
    const inViewport = rect.bottom > areaRect.top + 4 && rect.top < areaRect.bottom - 4
    if (inViewport && broken) out.failedVisible += 1
    if (inViewport && !broken && (img === null || !img.complete || img.naturalWidth === 0)) {
      if (cell.classList.contains('is-placeholder')) out.placeholdersVisible += 1
      else out.unloadedVisible += 1
    }
    const alt = img ? img.getAttribute('alt') || '' : ''
    const m = monthRe.exec(alt)
    if (m && area.classList.contains('timeline-pane')) {
      const fy = Number(m[1]); const fm = Number(m[2])
      const sy = Number(sec.dataset.year); const sm = Number(sec.dataset.month)
      if (fy !== sy || fm !== sm) out.misaligned.push({ alt, secYear: sy, secMonth: sm })
      // topCell year/month come from the authoritative section header.
      if (rect.top < topCellY) { topCellY = rect.top; out.topCell = { year: sy, month: sm, alt } }
    }
  }
  for (const sec of area?.querySelectorAll('.month-section') ?? []) {
    const rect = sec.getBoundingClientRect()
    const count = Number(sec.dataset.count)
    if (rect.top >= areaRect.top - 2 && rect.bottom <= areaRect.bottom + 2 && count <= 22) {
      const rendered = sec.querySelectorAll('.grid-cell').length
      if (rendered !== count) out.smallSectionMismatches.push({ year: sec.dataset.year, month: sec.dataset.month, count, rendered })
    }
  }
  const cur = document.querySelector('.axis-year.is-current')
  out.axisCurrent = cur ? Number(cur.dataset.year) : null
  const firstCell = area?.querySelector('.grid-cell')
  out.cellPx = firstCell ? firstCell.getBoundingClientRect().width : null
  out.scrollTop = top
  out.viewportHeight = vh
  return JSON.stringify(out)
})()
`

/** Successful decode plus a paint opportunity; failures are separate. */
export const VIEWPORT_LOADED = `JSON.stringify(window.__spnProbe.snapshot())`

/** Wait helper evaluated in-page until predicate true (poll loop driver). */
export const NOW = `performance.now()`
