import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { summarizeScroll, type ScrollSample } from '../../src/perf/scroll.js'
import { ARM_DRAG_PROBE, INSTALL_LIST_PROBE } from '../../src/perf/drag.js'
import { Cdp, launchChrome, sleep, type ChromeProcess } from '../../src/perf/cdp.js'
import { AUDIT, INSTALL_OBSERVERS, VIEWPORT_LOADED, beginMeasurement, MEASUREMENT, scrollScript, scrollToScript } from '../../src/perf/pagejs.js'

// Local data URLs only: no gateway, credentials, or NAS calls.
const pixel = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="red"/></svg>')
const cell = (id: string, top = 0, src = pixel) => `<div class="grid-cell" data-asset-id="${id}" style="position:absolute;top:${top}px;width:100px;height:100px"><img width="100" height="100" src="${src}"></div>`
const html = `<style>.timeline-pane,.folder-grid-pane{position:relative;width:200px;height:120px;overflow:auto}.is-hidden{display:none}</style>
<div class="timeline-pane">${cell('1')}${cell('2', 400)}<div style="height:600px"></div></div>
<div class="is-hidden"><div class="folder-grid-pane">${cell('hidden')}</div></div>`

describe('performance browser probes (local fixtures)', () => {
  let chrome: ChromeProcess
  let cdp: Cdp
  beforeAll(async () => {
    chrome = await launchChrome()
    cdp = await Cdp.connect(chrome.port)
    await cdp.send('Page.enable')
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: INSTALL_OBSERVERS })
  }, 30_000)
  afterAll(async () => {
    await cdp?.close()
    await chrome?.close()
  })
  beforeEach(async () => {
    await cdp.send('Page.navigate', { url: 'data:text/html,' + encodeURIComponent(html) })
    await eventually(`!!window.__spnProbe && !!document.querySelector('.grid-cell')`)
  })
  async function eventually(expression: string): Promise<void> {
    for (let i = 0; i < 100; i++) {
      if (await cdp.evaluate<boolean>(expression)) return
      await sleep(20)
    }
    throw new Error('condition not reached: ' + expression)
  }
  const snapshot = async () => JSON.parse(await cdp.evaluate<string>(VIEWPORT_LOADED)) as { ready: boolean; loaded: number; failed: number; ids: string[]; activeView: string }

  it('scopes successful decoded images to the active pane', async () => {
    await eventually('window.__spnProbe.snapshot().ready')
    expect(await snapshot()).toMatchObject({ ready: true, loaded: 1, ids: ['1'], activeView: 'timeline' })
    expect(JSON.parse(await cdp.evaluate<string>(AUDIT)).readiness.ids).toEqual(['1'])
    await cdp.evaluate(`document.querySelector('.timeline-pane').classList.add('is-hidden'); document.querySelector('.folder-grid-pane').parentElement.classList.remove('is-hidden')`)
    await eventually('window.__spnProbe.snapshot().ready')
    expect(await snapshot()).toMatchObject({ ids: ['hidden'], activeView: 'folder' })
  })

  it('rejects a deliberate no-op scroll and a clamped scroll', async () => {
    await expect(cdp.evaluate(scrollScript(0, 0.05))).rejects.toThrow('no-op scroll')
    await expect(cdp.evaluate(scrollToScript(0))).rejects.toThrow('no-op scroll')
  })

  it('moves the actual pane and observes changed visible IDs', async () => {
    await eventually('window.__spnProbe.snapshot().ready')
    const result = await cdp.evaluate<{ moved: number; before: { ids: string[] }; after: { ids: string[] } }>(scrollScript(2000, 0.2))
    expect(result.moved).toBeGreaterThan(0)
    expect(result.before.ids).toEqual(['1'])
    expect(result.after.ids).toEqual(['2'])
  })

  it('samples unloaded content during scrolling at bounded cadence', async () => {
    await eventually('window.__spnProbe.snapshot().ready')
    await cdp.evaluate(`document.querySelector('[data-asset-id="2"]').innerHTML = ''; const placeholder = document.createElement('div'); placeholder.className = 'grid-cell is-placeholder'; placeholder.style.cssText = 'position:absolute;top:100px;width:100px;height:300px'; document.querySelector('.timeline-pane').append(placeholder); window.snapshotCalls = 0; const originalSnapshot = window.__spnProbe.snapshot; window.__spnProbe.snapshot = () => { window.snapshotCalls++; return originalSnapshot() }`)
    const result = await cdp.evaluate<{ sampleIntervalMs: number; samples: ScrollSample[] }>(scrollScript(450, 1))
    const summary = summarizeScroll(result.samples)
    expect(result.sampleIntervalMs).toBe(100)
    expect(result.samples.some(s => s.pendingRatio !== null && s.pendingRatio > 0)).toBe(true)
    expect(summary.unloadedFraction).toBeGreaterThan(0)
    expect(summary.maxPendingIntervalMs).toBeGreaterThan(0)
    expect(result.samples.length).toBeLessThanOrEqual(Math.ceil(summary.durationMs / 100) + 2)
    expect(await cdp.evaluate('window.snapshotCalls')).toBe(result.samples.length)
  })

  it('records failures separately and cannot meet a successful-photo budget', async () => {
    await cdp.evaluate(`document.querySelector('.grid-cell').innerHTML = '<span class="cell-broken"></span>'`)
    await cdp.evaluate(beginMeasurement())
    await sleep(100)
    expect(await snapshot()).toMatchObject({ ready: false, loaded: 0, failed: 1 })
    const timing = JSON.parse(await cdp.evaluate<string>(MEASUREMENT))
    expect(timing.visible90Ms).toBeNull()
    expect(timing.fullVisibleMs).toBeNull()
  })

  it('requires decode completion and paint frames, then times a cached return positively', async () => {
    await cdp.evaluate(`const img = document.querySelector('img'); img.decode = () => new Promise(resolve => { window.releaseDecode = resolve })`)
    await cdp.evaluate(beginMeasurement('info.ids.includes("1")'))
    await eventually('!!window.releaseDecode')
    expect((await snapshot()).ready).toBe(false)
    await cdp.evaluate('window.releaseDecode()')
    await eventually('window.__spnMeasurement.fullVisibleMs > 0')
    await cdp.evaluate(beginMeasurement('info.ids.includes("1")'))
    await eventually('window.__spnMeasurement.fullVisibleMs > 0')
    const timing = JSON.parse(await cdp.evaluate<string>(MEASUREMENT))
    expect(timing.firstPreviewMs).toBeGreaterThan(0)
    expect(timing.fullVisibleMs).toBeGreaterThan(0)
  })

  it('keeps a rejected decode out of successful completion', async () => {
    await cdp.evaluate(`document.querySelector('img').decode = () => Promise.reject(new Error('decode failed'))`)
    await cdp.evaluate(beginMeasurement())
    await eventually('window.__spnProbe.snapshot().failed === 1')
    expect(await snapshot()).toMatchObject({ ready: false, loaded: 0, failed: 1 })
    expect(JSON.parse(await cdp.evaluate<string>(MEASUREMENT)).fullVisibleMs).toBeNull()
  })

  it('does not accept the previous result identity', async () => {
    await cdp.evaluate(beginMeasurement('info.ids.includes("2")'))
    await sleep(100)
    expect(JSON.parse(await cdp.evaluate<string>(MEASUREMENT)).fullVisibleMs).toBeNull()
    await cdp.evaluate(scrollToScript(400))
    await eventually('window.__spnMeasurement.fullVisibleMs > 0')
    expect(JSON.parse(await cdp.evaluate<string>(MEASUREMENT)).latest.ids).toEqual(['2'])
  })

  it('installs fresh observers on repeated navigation', async () => {
    await cdp.evaluate('window.__marker = true')
    await cdp.send('Page.navigate', { url: 'data:text/html,' + encodeURIComponent(html + '<p>second document</p>') })
    await eventually('!!window.__spnPerf && !window.__marker && !!document.querySelector("p")')
    expect(await cdp.evaluate('Array.isArray(window.__res) && Array.isArray(window.__frames)')).toBe(true)
  })

  it('captures list offsets, response completion, and cached asset identities locally', async () => {
    await cdp.evaluate(`window.fetch = async () => new Response(JSON.stringify({ items: [{ id: 10 }, { id: 11 }] }), { status: 200 })`)
    await cdp.evaluate(INSTALL_LIST_PROBE)
    await cdp.evaluate(`fetch('https://fixture.invalid/api/items', { method: 'POST', body: JSON.stringify({ offset: 200, limit: 200 }) })`)
    await eventually('window.__spnLists[0].end !== null')
    expect(await cdp.evaluate('window.__spnLists[0]')).toMatchObject({ path: '/api/items', offset: 200, limit: 200, ok: true })
    expect(await cdp.evaluate('window.__spnAssetOffsets.get("11")')).toBe(201)
  })

  it('completes both boundary pages after pointer release without another gesture', async () => {
    await cdp.evaluate(`document.querySelector('.timeline-pane').innerHTML = '<div class="axis-track"></div><div class="grid-cell is-placeholder" data-offset="199" style="width:100px;height:50px"></div><div class="grid-cell is-placeholder" data-offset="200" style="width:100px;height:50px"></div>'; window.__spnAssetOffsets = new Map()`)
    await cdp.evaluate(ARM_DRAG_PROBE)
    await cdp.evaluate(`document.querySelector('.axis-track').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); window.dispatchEvent(new PointerEvent('pointerup'))`)
    await eventually('window.__spnDrag.landing !== null')
    expect(await cdp.evaluate('window.__spnDrag.landing.map(c => c.offset)')).toEqual([199, 200])
    await cdp.evaluate(beginMeasurement('info.ids.includes("199") && info.ids.includes("200")'))
    await cdp.evaluate(`const cells = window.__spnProbe.cells(); cells[0].classList.remove('is-placeholder'); cells[0].dataset.assetId = '199'; cells[0].innerHTML = ${JSON.stringify(`<img width="50" height="50" src="${pixel}">`)}`)
    await sleep(100)
    expect(JSON.parse(await cdp.evaluate<string>(MEASUREMENT)).fullVisibleMs).toBeNull()
    await cdp.evaluate(`const second = window.__spnProbe.cells()[1]; second.classList.remove('is-placeholder'); second.dataset.assetId = '200'; second.innerHTML = ${JSON.stringify(`<img width="50" height="50" src="${pixel}">`)}`)
    await eventually('window.__spnMeasurement.fullVisibleMs > 0')
  })

  it('measures selected lightbox preview and XL independently', async () => {
    await cdp.evaluate(beginMeasurement('!!document.querySelector(".lightbox")', 'lightbox'))
    await cdp.evaluate(`document.body.insertAdjacentHTML('beforeend', ${JSON.stringify(`<div class="lightbox"><img class="lightbox-previous" src="${pixel}"><img class="lightbox-img-sm" width="100" height="100" src="${pixel}"></div>`)})`)
    await eventually('window.__spnMeasurement.firstPreviewMs > 0')
    expect(JSON.parse(await cdp.evaluate<string>(MEASUREMENT)).fullQualityMs).toBeNull()
    await cdp.evaluate(`document.querySelector('.lightbox').insertAdjacentHTML('beforeend', ${JSON.stringify(`<img class="lightbox-img-xl" width="100" height="100" src="${pixel}">`)})`)
    await eventually('window.__spnMeasurement.fullQualityMs > 0')
  })
})
