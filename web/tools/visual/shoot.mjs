/**
 * Capture every surface of the app as stable, comparable PNGs.
 *
 *   pnpm shots                       # boot fixtures + dev server, capture
 *   pnpm shots --out screenshots/before   # stable folder, so two runs diff
 *   pnpm shots --base http://localhost:3101
 *                                    # shoot an already-running stack (e.g. a
 *                                    # real NAS dev session) instead of fixtures
 *
 * Default mode boots `fixture-gateway.mjs` on a free port, points a Vite dev
 * server at it and drives the app with Playwright + the system Chrome. No NAS
 * credentials are involved. Fixture-only screenshots (login error/OTP, empty
 * result, failure toast, re-login dialog) are skipped in `--base` mode, since
 * they require the fixture's control endpoints — use fixtures to review those.
 *
 * File names are numbered and stable across runs; compare two folders by
 * pairing the same names (any image differ works, e.g. `magick compare`).
 * `index.html` in the output folder shows the whole run at a glance.
 */
import { spawn } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const WEB_ROOT = path.resolve(HERE, '../..')

// ---- args -----------------------------------------------------------------
const args = process.argv.slice(2)
function flag(name) {
  const index = args.indexOf(`--${name}`)
  return index === -1 ? undefined : args[index + 1]
}

const baseArg = flag('base')
const fixtureMode = baseArg === undefined
const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')
const outDir = path.resolve(process.cwd(), flag('out') ?? path.join('screenshots', stamp))

if (flag('help') !== undefined) {
  console.log('usage: pnpm shots [--out <dir>] [--base <url>]')
  process.exit(0)
}

// ---- processes ------------------------------------------------------------
const children = []
let browser
let baseUrl = baseArg?.replace(/\/$/, '')
let gatewayUrl = baseUrl

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => resolve(port))
    })
  })
}

function start(command, argv, options) {
  const child = spawn(command, argv, { stdio: ['ignore', 'pipe', 'pipe'], ...options })
  const log = []
  const collect = (chunk) => {
    log.push(chunk.toString())
    if (log.length > 200) log.shift()
  }
  child.stdout?.on('data', collect)
  child.stderr?.on('data', collect)
  child.on('error', (error) => log.push(`${error.message}\n`))
  children.push({ child, log })
  return { child, log }
}

async function waitForHttp(url, timeoutMs = 40_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url)
      if (response.ok) return
    } catch {
      // not up yet
    }
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  throw new Error(`timed out waiting for ${url}`)
}

async function bootFixtures() {
  const gatewayPort = await freePort()
  const webPort = await freePort()
  gatewayUrl = `http://127.0.0.1:${gatewayPort}`
  baseUrl = `http://127.0.0.1:${webPort}`

  start(process.execPath, [path.join(HERE, 'fixture-gateway.mjs'), '--port', String(gatewayPort)], {
    cwd: HERE,
  })
  // Spawn the Node entry directly (no pnpm wrapper) so SIGTERM reaches Vite
  // itself and never leaves an orphan holding the port. Bind explicitly:
  // Vite's `localhost` default can land on ::1 only, which the 127.0.0.1
  // readiness probe and the browser URL would then miss.
  start(process.execPath, [path.join(WEB_ROOT, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1'], {
    cwd: WEB_ROOT,
    env: {
      ...process.env,
      PORT: String(webPort),
      VITE_PROXY_TARGET: gatewayUrl,
    },
  })

  try {
    await Promise.all([
      waitForHttp(`${gatewayUrl}/health`),
      waitForHttp(`${baseUrl}/`),
    ])
  } catch (error) {
    for (const { child } of children) child.kill('SIGTERM')
    const tail = children.map((entry) => entry.log.join('').slice(-2000)).join('\n---\n')
    throw new Error(`${error.message}\n\nserver output:\n${tail}`)
  }
}

function shutdownServers() {
  for (const { child } of children) {
    if (child.exitCode === null) child.kill('SIGTERM')
  }
}

// ---- fixture controls -----------------------------------------------------
async function control(flags) {
  const response = await fetch(`${gatewayUrl}/__visual/config`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(flags),
  })
  if (!response.ok) throw new Error(`fixture control failed: ${response.status}`)
}

async function resetFixture() {
  if (!fixtureMode) return
  await fetch(`${gatewayUrl}/__visual/reset`, { method: 'POST' })
}

// ---- browser helpers ------------------------------------------------------
const consoleIssues = []
const failures = []
const captured = []

async function newPage({ width, height, auth = true, shotName }) {
  const context = await browser.newContext({
    baseURL: baseUrl,
    viewport: { width, height },
    deviceScaleFactor: 2,
  })
  if (auth) {
    await context.addInitScript(() => {
      localStorage.setItem('synphoneo.session', '1')
      localStorage.setItem('synphoneo.account', 'linyi')
    })
  }
  const page = await context.newPage()
  page.on('pageerror', (error) => consoleIssues.push(`${shotName}: ${String(error)}`))
  page.on('console', (message) => {
    // Non-2xx responses are surfaced in the UI by design (error copy, toast,
    // re-login dialog); the browser's resource line is noise for a capture run.
    if (message.type() !== 'error') return
    if (message.text().startsWith('Failed to load resource')) return
    consoleIssues.push(`${shotName}: ${message.text()}`)
  })
  return { context, page }
}

async function settle(page, ms = 350) {
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(ms)
}

async function waitForGrid(page) {
  await page.waitForSelector('.grid-cell img', { timeout: 20_000 })
  await page.waitForFunction(() => {
    const images = [...document.querySelectorAll('.grid-cell img')]
    return images.length > 0 && images.every((image) => image.complete)
  })
  await settle(page, 450)
}

async function scrollGrid(page, top) {
  await page.evaluate((value) => {
    const panes = [...document.querySelectorAll('.view-pane')]
    const scroller = panes.find((pane) => pane.scrollHeight > pane.clientHeight + 40)
      ?? document.querySelector('.grid-area')
    if (scroller) scroller.scrollTop = value
  }, top)
  await page.waitForTimeout(600)
}

function chipButton(page, label) {
  return page.locator('nav[aria-label="筛选条件"] .filter-chip-button', { hasText: label }).first()
}

async function openFilter(page, label) {
  await chipButton(page, label).click()
  await page.waitForSelector('.filter-popover')
  await settle(page, 300)
}

async function pickFirstRow(page) {
  await page.locator('.filter-popover .filter-row').first().click()
  await page.waitForTimeout(450)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(500)
}

function shotPath(name) {
  return path.join(outDir, `${name}.png`)
}

async function capture(shot) {
  const { name, width, height, auth = true, run } = shot
  let page
  let context
  try {
    await resetFixture()
    ;({ context, page } = await newPage({ width, height, auth, shotName: name }))
    await page.goto('/')
    await run(page)
    await settle(page, 250)
    await page.screenshot({ path: shotPath(name) })
    captured.push({ name, width, height })
    console.log(`  ✓ ${name}`)
  } catch (error) {
    failures.push({ name, error })
    console.error(`  ✗ ${name}: ${error.message}`)
    if (page !== undefined) {
      await page.screenshot({ path: shotPath(`${name}__failed`) }).catch(() => {})
    }
  } finally {
    await context?.close()
    await resetFixture()
  }
}

// ---- the surface list -----------------------------------------------------
const fixtureOnly = fixtureMode

const shots = [
  {
    name: '01-login-1440',
    width: 1440,
    height: 900,
    auth: false,
    run: async (page) => {
      await page.waitForSelector('.login-card')
      await page.waitForFunction(() => document.querySelector('.nas-address-value')?.textContent !== '…')
    },
  },
  {
    name: '02-login-390',
    width: 390,
    height: 844,
    auth: false,
    run: async (page) => {
      await page.waitForSelector('.login-card')
    },
  },
  {
    name: '03-login-error',
    width: 1440,
    height: 900,
    auth: false,
    skip: !fixtureOnly,
    run: async (page) => {
      await page.waitForSelector('.login-card')
      await page.getByLabel('账号').fill('visual-bad')
      await page.getByLabel('密码', { exact: true }).fill('wrong')
      await page.getByRole('button', { name: '登录', exact: true }).click()
      await page.waitForSelector('.login-error')
    },
  },
  {
    name: '04-login-otp',
    width: 1440,
    height: 900,
    auth: false,
    skip: !fixtureOnly,
    run: async (page) => {
      await page.waitForSelector('.login-card')
      await page.getByLabel('账号').fill('visual-otp')
      await page.getByLabel('密码', { exact: true }).fill('secret')
      await page.getByRole('button', { name: '登录', exact: true }).click()
      await page.waitForSelector('input[autocomplete="one-time-code"]')
    },
  },
  {
    name: '05-timeline-1920',
    width: 1920,
    height: 1080,
    run: waitForGrid,
  },
  {
    name: '06-timeline-1440',
    width: 1440,
    height: 900,
    run: waitForGrid,
  },
  {
    name: '07-timeline-1024',
    width: 1024,
    height: 800,
    run: waitForGrid,
  },
  {
    name: '08-timeline-390',
    width: 390,
    height: 844,
    run: waitForGrid,
  },
  {
    name: '09-timeline-scrolled',
    width: 1440,
    height: 900,
    run: async (page) => {
      await waitForGrid(page)
      await scrollGrid(page, 3200)
      await page.locator('.axis').hover({ position: { x: 18, y: 260 } })
      await settle(page, 400)
    },
  },
  {
    name: '10-timeline-dense',
    width: 1440,
    height: 900,
    run: async (page) => {
      await waitForGrid(page)
      await page.locator('.density-switch').click()
      await settle(page, 600)
    },
  },
  {
    name: '11-timeline-hover',
    width: 1440,
    height: 900,
    run: async (page) => {
      await waitForGrid(page)
      await page.locator('.grid-cell').nth(4).hover()
      await settle(page, 250)
    },
  },
  {
    name: '12-filters-date',
    width: 1440,
    height: 900,
    run: async (page) => {
      await waitForGrid(page)
      await openFilter(page, '日期')
    },
  },
  {
    name: '13-filters-person',
    width: 1440,
    height: 900,
    run: async (page) => {
      await waitForGrid(page)
      await openFilter(page, '人物')
    },
  },
  {
    name: '14-filters-camera',
    width: 1440,
    height: 900,
    run: async (page) => {
      await waitForGrid(page)
      await openFilter(page, '相机')
    },
  },
  {
    name: '15-filters-lens',
    width: 1440,
    height: 900,
    run: async (page) => {
      await waitForGrid(page)
      await openFilter(page, '镜头')
    },
  },
  {
    name: '16-filters-tag',
    width: 1440,
    height: 900,
    run: async (page) => {
      await waitForGrid(page)
      await openFilter(page, '标签')
    },
  },
  {
    name: '17-filters-rating',
    width: 1440,
    height: 900,
    run: async (page) => {
      await waitForGrid(page)
      await openFilter(page, '评分')
    },
  },
  {
    name: '18-filters-folder',
    width: 1440,
    height: 900,
    run: async (page) => {
      await waitForGrid(page)
      await openFilter(page, '文件夹')
    },
  },
  {
    name: '19-filters-active',
    width: 1440,
    height: 900,
    run: async (page) => {
      await waitForGrid(page)
      await openFilter(page, '相机')
      await pickFirstRow(page)
      await openFilter(page, '人物')
      await pickFirstRow(page)
      await page.waitForTimeout(700)
    },
  },
  {
    name: '20-filters-keyword',
    width: 1440,
    height: 900,
    run: async (page) => {
      await waitForGrid(page)
      await page.locator('#keyword-box').fill('海边')
      await page.locator('#keyword-box').press('Enter')
      await page.waitForTimeout(900)
    },
  },
  {
    name: '21-folders-empty',
    width: 1440,
    height: 900,
    run: async (page) => {
      await waitForGrid(page)
      await page.getByRole('group', { name: '视图切换' }).getByRole('button', { name: '文件夹' }).click()
      await page.waitForSelector('.folder-tree-row')
      await settle(page, 500)
    },
  },
  {
    name: '22-folders-tree',
    width: 1440,
    height: 900,
    run: async (page) => {
      await waitForGrid(page)
      await page.getByRole('group', { name: '视图切换' }).getByRole('button', { name: '文件夹' }).click()
      await page.waitForSelector('.folder-tree-row')
      // Expand the newest year (the root lists years ascending) and select one
      // of its children, so the capture shows an expanded branch + grid.
      const yearRow = page.locator('.folder-tree-row').filter({
        has: page.locator('button[data-folder-id="2026"]'),
      })
      await yearRow.locator('.folder-tree-expander').click()
      await page.waitForTimeout(500)
      await page.locator('button[data-folder-id="20261"]').click()
      await page.waitForSelector('.folder-grid-pane .grid-cell img')
      await settle(page, 600)
    },
  },
  {
    name: '23-folders-390',
    width: 390,
    height: 844,
    run: async (page) => {
      await waitForGrid(page)
      await page.getByRole('group', { name: '视图切换' }).getByRole('button', { name: '文件夹' }).click()
      await page.waitForSelector('.folder-tree-row')
      await page.locator('button[data-folder-id="2025"]').click()
      await page.waitForSelector('.folder-grid-pane .grid-cell img')
      await settle(page, 600)
    },
  },
  {
    name: '24-lightbox',
    width: 1440,
    height: 900,
    run: async (page) => {
      await waitForGrid(page)
      await page.locator('.grid-cell').nth(2).click()
      await page.waitForSelector('.lightbox-img-xl')
      await settle(page, 700)
    },
  },
  {
    name: '25-lightbox-exif-hidden',
    width: 1440,
    height: 900,
    run: async (page) => {
      await waitForGrid(page)
      await page.locator('.grid-cell').nth(2).click()
      await page.waitForSelector('.lightbox-img-xl')
      await settle(page, 500)
      await page.keyboard.press('i')
      await settle(page, 250)
    },
  },
  {
    name: '26-lightbox-idle',
    width: 1440,
    height: 900,
    run: async (page) => {
      await waitForGrid(page)
      await page.locator('.grid-cell').nth(2).click()
      await page.waitForSelector('.lightbox-img-xl')
      await page.waitForTimeout(2600)
    },
  },
  {
    name: '27-empty-filtered',
    width: 1440,
    height: 900,
    skip: !fixtureOnly,
    run: async (page) => {
      await waitForGrid(page)
      await control({ empty: true })
      await openFilter(page, '相机')
      await pickFirstRow(page)
      await page.waitForSelector('.grid-empty')
      await page.waitForFunction(() => document.querySelector('.grid-empty')?.textContent?.includes('没有符合条件'))
      await settle(page, 400)
    },
  },
  {
    name: '28-empty-space',
    width: 1440,
    height: 900,
    run: async (page) => {
      await waitForGrid(page)
      await page.getByRole('group', { name: '空间切换' }).getByRole('button', { name: '共享' }).click()
      await page.waitForSelector('.grid-empty')
      await page.waitForFunction(() => document.querySelector('.grid-empty')?.textContent?.includes('这个空间没有照片'))
      await settle(page, 400)
    },
  },
  {
    name: '29-error-toast',
    width: 1440,
    height: 900,
    skip: !fixtureOnly,
    run: async (page) => {
      await waitForGrid(page)
      await control({ fail: true })
      await scrollGrid(page, 12_000)
      await page.waitForSelector('.toast', { timeout: 20_000 })
      await settle(page, 250)
    },
  },
  {
    name: '30-relogin',
    width: 1440,
    height: 900,
    skip: !fixtureOnly,
    run: async (page) => {
      await waitForGrid(page)
      await control({ expire: true })
      await scrollGrid(page, 9000)
      await page.waitForSelector('dialog.relogin-backdrop', { timeout: 20_000 })
      await settle(page, 500)
    },
  },
  {
    name: '31-account-menu',
    width: 1440,
    height: 900,
    run: async (page) => {
      await waitForGrid(page)
      await page.locator('.account-button').click()
      await page.waitForSelector('.account-popover')
      await settle(page, 250)
    },
  },
]

// ---- index ----------------------------------------------------------------
function indexHtml() {
  const cards = captured
    .map(
      (shot) => `      <figure>
        <a href="${shot.name}.png"><img src="${shot.name}.png" alt="${shot.name}" loading="lazy"></a>
        <figcaption>${shot.name} <span>${shot.width}×${shot.height}</span></figcaption>
      </figure>`,
    )
    .join('\n')
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>SynPhoNeo screenshots — ${path.basename(outDir)}</title>
<style>
  :root { color-scheme: dark; }
  body { margin: 0; padding: 32px; background: #0a0a0b; color: #f4f2ef; font: 13px/1.4 system-ui, sans-serif; }
  h1 { font-size: 16px; font-weight: 500; margin: 0 0 4px; }
  p.meta { color: #8b857c; margin: 0 0 28px; }
  main { display: grid; grid-template-columns: repeat(auto-fill, minmax(340px, 1fr)); gap: 24px; }
  figure { margin: 0; }
  img { display: block; width: 100%; height: auto; border: 1px solid rgba(244,242,239,.12); border-radius: 10px; background: #101012; }
  figcaption { margin-top: 8px; font-variant-numeric: tabular-nums; }
  figcaption span { color: #8b857c; margin-left: 6px; }
</style>
</head>
<body>
  <h1>SynPhoNeo — visual capture</h1>
  <p class="meta">${new Date().toISOString()} · ${captured.length} surfaces · ${baseUrl}</p>
  <main>
${cards}
  </main>
</body>
</html>
`
}

// ---- run ------------------------------------------------------------------
await mkdir(outDir, { recursive: true })
if (fixtureMode) {
  console.log('booting fixture stack…')
  await bootFixtures()
} else {
  console.log(`using running stack at ${baseUrl}`)
}

try {
  browser = await chromium.launch(
    process.env.E2E_CHROME_PATH !== undefined
      ? { executablePath: process.env.E2E_CHROME_PATH }
      : { channel: 'chrome' },
  )
} catch (error) {
  shutdownServers()
  throw new Error(`could not launch Chrome (set E2E_CHROME_PATH to point at a binary): ${error.message}`)
}

console.log(`capturing ${shots.length} surfaces into ${outDir}`)
try {
  for (const shot of shots) {
    if (shot.skip) {
      console.log(`  – ${shot.name} (fixture mode only)`)
      continue
    }
    await capture(shot)
  }
} finally {
  await browser?.close()
  shutdownServers()
}

await writeFile(path.join(outDir, 'index.html'), indexHtml())

const uniqueIssues = [...new Set(consoleIssues)].slice(0, 20)
if (uniqueIssues.length > 0) {
  console.log(`\nconsole errors (${uniqueIssues.length}):`)
  for (const issue of uniqueIssues) console.log(`  ${issue}`)
}

console.log(`\n${captured.length} screenshots → ${outDir}`)
console.log(`open ${path.join(outDir, 'index.html')}`)

if (failures.length > 0) {
  console.error(`\n${failures.length} surface(s) failed:`)
  for (const { name, error } of failures) console.error(`  ${name}: ${error.message}`)
  process.exitCode = 1
}

