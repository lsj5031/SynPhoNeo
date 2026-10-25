/**
 * Deterministic stand-in for the gateway, for screenshot runs only.
 *
 * `web/tools/visual/shoot.mjs` boots this on a spare port and points a dev web
 * server at it, so a visual review never needs NAS credentials, never logs
 * into a real DSM account and always renders the same library. It is a dev
 * tool: nothing here is shipped, and the control endpoints under `/__visual/`
 * exist only so the capture script can request failure states on cue.
 *
 *   node tools/visual/fixture-gateway.mjs --port 3110
 *
 * Bookkeeping:
 *   POST /__visual/config { empty?, fail?, expire? }  merge flags
 *   POST /__visual/reset                              clear every flag
 *   GET  /__visual/state                              current flags
 *
 *   empty   buckets/count/items report an empty result set
 *   fail    list endpoints answer 500 (drives the 加载失败 toast)
 *   expire  the NEXT /api/items answers 401, then clears itself (drives the
 *           inline re-login dialog); one-shot so parked requests cannot loop
 */
import http from 'node:http'

const portFlag = process.argv.indexOf('--port')
const PORT = portFlag === -1 ? 3110 : Number(process.argv[portFlag + 1])

// ---- deterministic pseudo-random ------------------------------------------
let seed = 987654321
function rnd() {
  seed = (seed * 1103515245 + 12345) % 2147483648
  return seed / 2147483648
}

function hash(n) {
  let x = (n * 2654435761) % 4294967296
  x ^= x >>> 13
  x = (x * 1274126177) % 4294967296
  return x >>> 0
}

const PALETTES = [
  ['#1b2a41', '#3d5a80', '#98c1d9', '#e0fbfc'],
  ['#2b1d12', '#7a4e2d', '#d9a066', '#f0d3a0'],
  ['#101f16', '#2f5d3f', '#7fae7a', '#d6e2b8'],
  ['#241217', '#5d2e3a', '#b1685f', '#e8c7b3'],
  ['#141414', '#2e2e2e', '#6b6b6b', '#cfcfcf'],
  ['#0d1321', '#243b53', '#4a6b8a', '#c3d5e5'],
  ['#2a2118', '#6b5334', '#b08c53', '#e9d6b0'],
  ['#1a1026', '#3b2a5a', '#7a5fa8', '#d4c2ec'],
]

/** Landscape stand-in for a photo (svg keeps the harness dependency-free). */
function photoSvg(id, width, height) {
  const h = hash(id)
  const p = PALETTES[h % PALETTES.length]
  const horizon = 52 + ((h >> 5) % 26)
  const sunX = 30 + (h % 45)
  const sunY = 18 + ((h >> 3) % 28)
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 100 100" preserveAspectRatio="xMidYMid slice">
  <rect width="100" height="100" fill="${p[0]}"/>
  <rect y="${horizon}" width="100" height="${100 - horizon}" fill="${p[1]}"/>
  <circle cx="${sunX}" cy="${sunY}" r="${7 + (h % 8)}" fill="${p[2]}" opacity="0.85"/>
  <path d="M0 ${horizon} L${14 + (h % 18)} ${horizon - 20 - (h % 12)} L${42 + (h % 16)} ${horizon - 4} L${68 - (h % 12)} ${horizon - 24} L100 ${horizon} Z" fill="${p[1]}" opacity="0.92"/>
  <path d="M0 ${horizon + 7} Q ${28 + (h % 24)} ${horizon - 2} 100 ${horizon + 12} L100 100 L0 100 Z" fill="${p[0]}" opacity="0.4"/>
  <rect x="7" y="80" width="${16 + (h % 26)}" height="1.8" fill="${p[3]}" opacity="0.5"/>
  <rect x="7" y="85" width="${10 + ((h >> 2) % 20)}" height="1.2" fill="${p[3]}" opacity="0.32"/>
</svg>`
}

// ---- seeded library -------------------------------------------------------
const YEARS = []
for (let year = 2016; year <= 2026; year++) YEARS.push(year)

const assets = []
const buckets = []
let id = 100000
for (const year of YEARS) {
  for (let month = 1; month <= 12; month++) {
    const count = 14 + Math.round(rnd() * 54) + (month >= 5 && month <= 9 ? 22 : 0)
    buckets.push({ year, month, count })
    for (let i = 0; i < count; i++) {
      const roll = rnd()
      const type = roll > 0.975 ? 'video' : roll > 0.955 ? 'live' : 'photo'
      assets.push({
        id: id++,
        filename: `IMG_${year}${String(month).padStart(2, '0')}_${String(i + 1).padStart(4, '0')}.JPG`,
        type,
        takenAt: Math.floor(Date.UTC(year, month - 1, 1 + ((i * 7) % 27), 8 + (i % 12), (i * 13) % 60) / 1000),
        // Spread items over the year's three child folders so folder browsing
        // shows a believable subset; folder ids are year*10 + branch.
        folderId: year * 10 + 1 + (i % 3),
        cacheKey: `ck${hash(year * 100 + month)}`,
        thumb: { sm: true, m: true, xl: true },
        width: 4000,
        height: 3000,
        ...(type === 'video' ? { duration: 9 + (hash(i) % 260) } : {}),
      })
    }
  }
}
// Buckets and items must share one order: newest first, months contiguous.
assets.sort((a, b) => b.takenAt - a.takenAt)
buckets.reverse()

/** An account with no shared content: empty facet lists, no ratings. */
const sharedFacets = { person: [], camera: [], lens: [], tag: [], folder: [], hasRating: false }

const facets = {
  person: [
    { id: 1, name: '林一', count: 1842, coverId: assets[3].id },
    { id: 2, name: '陈默', count: 964, coverId: assets[11].id },
    { id: 3, name: '妈妈', count: 731, coverId: assets[27].id },
    { id: 4, name: '阿泽', count: 512, coverId: assets[41].id },
    { id: 5, name: '小雨', count: 318, coverId: assets[55].id },
  ],
  camera: [
    { id: 1, name: 'Sony ILCE-7M4' },
    { id: 2, name: 'FUJIFILM X-T5' },
    { id: 3, name: 'Canon EOS R6' },
    { id: 4, name: 'Apple iPhone 15 Pro' },
    { id: 5, name: 'Nikon Z6_2' },
  ],
  lens: [
    { id: 1, name: 'FE 24-70mm F2.8 GM II' },
    { id: 2, name: 'XF 33mm F1.4 R LM WR' },
    { id: 3, name: 'RF 50mm F1.2 L USM' },
    { id: 4, name: 'FE 70-200mm F2.8 GM OSS' },
  ],
  tag: [
    { id: 1, name: '海边' },
    { id: 2, name: '旅行' },
    { id: 3, name: '家人' },
    { id: 4, name: '夜景' },
    { id: 5, name: '胶片' },
  ],
  folder: YEARS.map((year) => ({ id: year, name: String(year) })),
  // No `album` key on purpose: this mirrors the D31 DSM build, where the
  // album dimension is hidden (VAL-FLT-002).
  hasRating: true,
}

const exif = {
  Make: 'SONY',
  Model: 'ILCE-7M4',
  LensModel: 'FE 24-70mm F2.8 GM II',
  FocalLength: '35 mm',
  FNumber: '2.8',
  ExposureTime: '1/250',
  ISOSpeedRatings: '400',
  'Date and Time (original)': '2024:05:18 17:42:11',
}

function childrenOf(parent) {
  if (parent === 0) {
    return YEARS.map((year) => ({ id: year, name: String(year), parentId: null }))
  }
  if (YEARS.includes(parent)) {
    return ['旅行', '家人', '日常'].map((name, index) => ({
      id: parent * 10 + index + 1,
      name: `${parent}-${name}`,
      parentId: parent,
    }))
  }
  return []
}

// ---- server ---------------------------------------------------------------
const control = { empty: false, fail: false, expire: false }

function json(res, status, body) {
  const text = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(text),
    'cache-control': 'no-store',
  })
  res.end(text)
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'))
      } catch {
        resolve({})
      }
    })
  })
}

/** Folder filtering mirrors the gateway: a year folder includes its subtree. */
function itemsFor(filter) {
  if (filter.space === 'shared') return []
  const folderId = Number(filter.folderId)
  if (!Number.isFinite(folderId) || folderId <= 0) return assets
  return folderId >= 10_000
    ? assets.filter((asset) => asset.folderId === folderId)
    : assets.filter((asset) => Math.floor(asset.folderId / 10) === folderId)
}

function health() {
  return { ok: true, nasUrl: 'http://192.168.1.24:5001' }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost')
  const path = url.pathname

  if (path === '/__visual/state') return json(res, 200, control)
  if (path === '/__visual/config') {
    const body = await readBody(req)
    for (const key of ['empty', 'fail', 'expire']) {
      if (typeof body[key] === 'boolean') control[key] = body[key]
    }
    return json(res, 200, control)
  }
  if (path === '/__visual/reset') {
    control.empty = false
    control.fail = false
    control.expire = false
    return json(res, 200, control)
  }

  if (path === '/health') return json(res, 200, health())

  if (path === '/api/login' && req.method === 'POST') {
    const body = await readBody(req)
    // Two deliberate login poses, so the login page's error and OTP states can
    // be captured without failing against a real DSM account.
    if (body.account === 'visual-bad') {
      return json(res, 400, { code: 400, message: '账号或密码不对' })
    }
    if (body.account === 'visual-otp') {
      return json(res, 403, { code: 403, message: '需要两步验证码' })
    }
    res.writeHead(204, {
      'set-cookie': 'spn_cns=visual-fixture; Path=/; SameSite=Lax',
    })
    return res.end()
  }

  if (path === '/api/logout') {
    res.writeHead(204)
    return res.end()
  }

  // Shared with no content mirrors the isolated test account: empty facets
  // hide every dimension except 日期 (VAL-EX-012) instead of offering empty
  // popovers for data this space cannot have.
  if (path === '/api/facets') {
    return json(res, 200, url.searchParams.get('space') === 'shared' ? sharedFacets : facets)
  }

  if (path === '/api/buckets' || path === '/api/count') {
    const body = await readBody(req)
    const shared = body.space === 'shared'
    if (control.fail) return json(res, 500, { code: 500, message: '加载失败' })
    if (path === '/api/count') {
      return json(res, 200, { total: control.empty || shared ? 0 : itemsFor(body).length })
    }
    return json(res, 200, control.empty || shared ? [] : buckets)
  }

  if (path === '/api/items') {
    const body = await readBody(req)
    if (control.expire) {
      control.expire = false
      return json(res, 401, { code: 401, message: '会话已过期，请重新登录' })
    }
    if (control.fail) return json(res, 500, { code: 500, message: '加载失败' })
    if (control.empty || body.space === 'shared') {
      return json(res, 200, { offset: Number(body.offset ?? 0), items: [] })
    }
    const offset = Number(body.offset ?? 0)
    const limit = Number(body.limit ?? 200)
    return json(res, 200, { offset, items: itemsFor(body).slice(offset, offset + limit) })
  }

  if (path === '/api/folders') {
    const parent = Number(url.searchParams.get('parent') ?? 0)
    return json(res, 200, childrenOf(parent))
  }

  if (path.startsWith('/api/exif/')) return json(res, 200, exif)

  if (path.startsWith('/api/thumb/')) {
    const match = /^\/api\/thumb\/(\d+)\//.exec(path)
    const assetId = match ? Number(match[1]) : 1
    const size = path.endsWith('/xl')
      ? [1200, 800]
      : path.endsWith('/m')
        ? [600, 600]
        : [400, 400]
    res.writeHead(200, {
      'content-type': 'image/svg+xml',
      'cache-control': 'public, max-age=31536000, immutable',
    })
    return res.end(photoSvg(assetId, size[0], size[1]))
  }

  if (path.startsWith('/api/original/')) {
    const match = /^\/api\/original\/(\d+)/.exec(path)
    res.writeHead(200, { 'content-type': 'image/svg+xml' })
    return res.end(photoSvg(Number(match?.[1] ?? 1), 1600, 1067))
  }

  if (path.startsWith('/api/video/')) {
    // No codec in a fixture: the lightbox shows its honest playback-error lane.
    return json(res, 404, { code: 404, message: '视频暂不可用' })
  }

  return json(res, 404, { code: 404, message: 'not found' })
})

server.listen(PORT, '127.0.0.1', () => {
  console.log(`visual fixture gateway on http://127.0.0.1:${PORT} (${assets.length} assets)`)
})

function shutdown() {
  server.close(() => process.exit(0))
  setTimeout(() => process.exit(0), 500).unref()
}
process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
