/**
 * Page-side JavaScript snippets injected via Runtime.evaluate for the PERF
 * runs. Each export is a source string (injected, not imported) so everything
 * runs inside the measurement browser (PRD §6.7 measurement standard).
 */

/** Longtask + resource observers + rAF frame monitor. Idempotent. */
export const INSTALL_OBSERVERS = `
(() => {
  if (window.__spnPerf) return 'already'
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

/** rAF-driven scroller over .grid-area (the app's single scroll container). */
export function scrollScript(speedPxSec: number, durationSec: number): string {
  return `
(() => new Promise((resolve) => {
  const el = document.querySelector('.grid-area')
  if (!el) { resolve('no-grid-area'); return }
  let last = performance.now()
  const elapsedStart = last
  const step = (t) => {
    const dt = (t - last) / 1000
    last = t
    el.scrollTop += ${speedPxSec} * dt
    if ((t - elapsedStart) / 1000 >= ${durationSec}) { resolve('done'); return }
    requestAnimationFrame(step)
  }
  requestAnimationFrame(step)
}))()`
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
  const area = document.querySelector('.grid-area')
  const top = area ? area.scrollTop : 0
  const vh = area ? area.clientHeight : 0
  const areaRect = area ? area.getBoundingClientRect() : { top: 0, bottom: 0, left: 0, right: 0 }
  const out = { sections: [], topCell: null, axisCurrent: null, misaligned: [], unloadedVisible: 0, placeholdersVisible: 0, smallSectionMismatches: [], cellPx: null }
  // Fixture filenames are IMG_YYYYMMDD_HHMMSS.jpg (date embedded, not
  // anchored) — match the first date-like run anywhere in the alt.
  const monthRe = /(\\d{4})(\\d{2})(\\d{2})/
  const cells = [...document.querySelectorAll('.grid-cell')]
  let topCellY = Infinity
  for (const cell of cells) {
    const rect = cell.getBoundingClientRect()
    if (rect.bottom < areaRect.top || rect.top > areaRect.bottom) continue
    const sec = cell.closest('.month-section')
    if (!sec) continue
    const img = cell.querySelector('img')
    const broken = cell.querySelector('.cell-broken') !== null
    const inViewport = rect.bottom > areaRect.top + 4 && rect.top < areaRect.bottom - 4
    if (inViewport && !broken && (img === null || !img.complete || img.naturalWidth === 0)) {
      if (cell.classList.contains('is-placeholder')) out.placeholdersVisible += 1
      else out.unloadedVisible += 1
    }
    const alt = img ? img.getAttribute('alt') || '' : ''
    const m = monthRe.exec(alt)
    if (m) {
      const fy = Number(m[1]); const fm = Number(m[2])
      const sy = Number(sec.dataset.year); const sm = Number(sec.dataset.month)
      if (fy !== sy || fm !== sm) out.misaligned.push({ alt, secYear: sy, secMonth: sm })
      // topCell year/month come from the authoritative section header.
      if (rect.top < topCellY) { topCellY = rect.top; out.topCell = { year: sy, month: sm, alt } }
    }
  }
  for (const sec of document.querySelectorAll('.month-section')) {
    const rect = sec.getBoundingClientRect()
    const count = Number(sec.dataset.count)
    if (rect.top >= areaRect.top - 2 && rect.bottom <= areaRect.bottom + 2 && count <= 22) {
      const rendered = sec.querySelectorAll('.grid-cell').length
      if (rendered !== count) out.smallSectionMismatches.push({ year: sec.dataset.year, month: sec.dataset.month, count, rendered })
    }
  }
  const cur = document.querySelector('.axis-year.is-current')
  out.axisCurrent = cur ? Number(cur.dataset.year) : null
  const firstCell = document.querySelector('.grid-cell')
  out.cellPx = firstCell ? firstCell.getBoundingClientRect().width : null
  out.scrollTop = top
  out.viewportHeight = vh
  return JSON.stringify(out)
})()
`

/** First-viewport load audit: all in-viewport cells have a loaded img (or broken mark). */
export const VIEWPORT_LOADED = `
(() => {
  const area = document.querySelector('.grid-area')
  if (!area) return JSON.stringify({ ready: false, reason: 'no grid-area' })
  const areaRect = area.getBoundingClientRect()
  const cells = [...document.querySelectorAll('.grid-cell')]
  let inViewport = 0
  let loaded = 0
  let cellPx = null
  const ids = []
  for (const cell of cells) {
    const rect = cell.getBoundingClientRect()
    if (rect.bottom < areaRect.top + 4 || rect.top > areaRect.bottom - 4) continue
    inViewport += 1
    if (cellPx === null) cellPx = rect.width
    const img = cell.querySelector('img')
    const broken = cell.querySelector('.cell-broken') !== null
    if (broken || (img !== null && img.complete && img.naturalWidth > 0)) {
      loaded += 1
      const id = cell.dataset.assetId
      if (id !== undefined) ids.push(id)
    }
  }
  return JSON.stringify({ ready: inViewport > 0 && loaded === inViewport, inViewport, loaded, cellPx, ids })
})()
`

/** Wait helper evaluated in-page until predicate true (poll loop driver). */
export const NOW = `performance.now()`
