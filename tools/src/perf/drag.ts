/** Browser-observed metadata requests; clocks are performance.now() milliseconds. */
export interface ListRequest {
  path: string
  start: number
  end: number | null
  ok: boolean
  offset: number | null
  limit: number | null
}

export interface DragEvidence {
  dragStart: number
  releaseAt: number
  end: number
  visibleOffsets: number[]
  missingOffsets: number[]
  ready: boolean
  identityMatches: boolean
  stableLanding: boolean
  requests: ListRequest[]
}

/** Browser admission evidence; NAS semaphore occupancy requires gateway logs. */
export function assessDrag(e: DragEvidence) {
  const requests = e.requests.filter(r => r.start < e.end && (r.end === null || r.end > e.dragStart))
  const duringDrag = requests.filter(r => r.start >= e.dragStart && r.start < e.releaseAt)
  const afterRelease = requests.filter(r => r.start >= e.releaseAt)
  const visible = afterRelease.filter(r => r.path === '/api/items' && r.offset !== null && r.limit !== null &&
    e.visibleOffsets.some(offset => offset >= r.offset! && offset < r.offset! + r.limit!))
  const overscan = afterRelease.filter(r => r.path === '/api/items' && !visible.includes(r))
  const other = afterRelease.filter(r => r.path !== '/api/items')
  const covers = (r: ListRequest, offset: number) => r.offset !== null && r.limit !== null && offset >= r.offset && offset < r.offset + r.limit
  const distinctVisiblePages = new Set(visible.map(r => `${r.offset}:${r.limit}`))
  const duplicates = visible.length - distinctVisiblePages.size
  const missingCompleted = e.missingOffsets.every(offset => requests.some(r => r.path === '/api/items' &&
    r.ok && r.end !== null && r.end <= e.end && covers(r, offset)))
  // Every missing visible page must be admitted before speculative requests.
  // Overscan may overlap visible responses; it need not wait for photo decode.
  const admissionAt = e.missingOffsets.length === 0 ? e.releaseAt : Math.max(...e.missingOffsets.map(offset => {
    const candidates = requests.filter(r => r.path === '/api/items' && covers(r, offset))
    return candidates.length ? Math.min(...candidates.map(r => r.start)) : Infinity
  }))
  const earlyOverscan = overscan.filter(r => r.start <= Math.max(e.releaseAt, admissionAt))
  const events = requests.flatMap(r => [
    { at: Math.max(e.dragStart, r.start), delta: 1 },
    { at: Math.min(e.end, r.end ?? e.end), delta: -1 },
  ]).sort((a, b) => a.at - b.at || a.delta - b.delta)
  let active = 0, maxConcurrent = 0
  for (const event of events) { active += event.delta; maxConcurrent = Math.max(maxConcurrent, active) }
  const checks = {
    noListStartsDuringDrag: duringDrag.length === 0,
    allVisiblePhotosReady: e.ready && e.identityMatches && e.stableLanding && e.visibleOffsets.length > 0,
    allMissingVisiblePagesCompleted: missingCompleted,
    visibleRequestsBoundedByDistinctPages: duplicates === 0,
    overscanDeferredUntilVisibleAdmission: earlyOverscan.length === 0,
    noOtherPostReleaseListWork: other.length === 0,
    aggregateBrowserListConcurrencyAtMostTwo: maxConcurrent <= 2,
  }
  return { pass: Object.values(checks).every(Boolean), checks, duringDrag, afterReleaseVisible: visible,
    deferredOverscan: overscan.filter(r => !earlyOverscan.includes(r)), earlyOverscan, otherAfterRelease: other,
    distinctVisiblePages: [...distinctVisiblePages], duplicateVisibleRequests: duplicates,
    maxConcurrentBrowserListRequests: maxConcurrent }
}

/** Capture POST offsets and successful response identities, including cached pages. */
export const INSTALL_LIST_PROBE = `
(() => {
  if (window.__spnLists) return
  window.__spnLists = []
  window.__spnAssetOffsets = new Map()
  const original = window.fetch
  window.fetch = async function(input, init) {
    const path = new URL(typeof input === 'string' || input instanceof URL ? input : input.url, location.href).pathname
    if (!/^\\/api\\/(items|buckets|count|facets|folders)(\\/|$)/.test(path)) return original.apply(this, arguments)
    let body = {}
    try { body = JSON.parse(init?.body ?? '{}') } catch { /* non-JSON request */ }
    const record = { path, start: performance.now(), end: null, ok: false,
      offset: Number.isInteger(body.offset) ? body.offset : null,
      limit: Number.isInteger(body.limit) ? body.limit : null }
    window.__spnLists.push(record)
    try {
      const response = await original.apply(this, arguments)
      const copy = response.clone()
      copy.text().then(text => {
        record.ok = response.ok
        if (response.ok && path === '/api/items' && record.offset !== null) {
          try {
            const page = JSON.parse(text)
            page.items.forEach((item, index) => window.__spnAssetOffsets.set(String(item.id), record.offset + index))
          } catch { record.ok = false }
        }
        record.end = performance.now()
      }, () => { record.end = performance.now() })
      return response
    } catch (error) { record.end = performance.now(); throw error }
  }
})()
`

/** Capture the actual pointer boundaries, not a later CDP round trip. */
export const ARM_DRAG_PROBE = `
(() => {
  const track = document.querySelector('.axis-track')
  if (!track) throw new Error('axis track missing')
  window.__spnDrag = { start: null, release: null, landing: null }
  track.addEventListener('pointerdown', () => { window.__spnDrag.start = performance.now() }, { once: true, capture: true })
  window.addEventListener('pointerup', () => {
    window.__spnDrag.release = performance.now()
    requestAnimationFrame(() => requestAnimationFrame(() => {
      window.__spnDrag.landing = window.__spnProbe.cells().map(cell => ({
        id: cell.dataset.assetId ?? null,
        offset: cell.dataset.offset !== undefined ? Number(cell.dataset.offset) : window.__spnAssetOffsets.get(cell.dataset.assetId) ?? null,
        missing: cell.classList.contains('is-placeholder'),
      }))
      window.__spnDrag.scrollTop = window.__spnProbe.pane().scrollTop
    }))
  }, { once: true, capture: true })
})()
`
