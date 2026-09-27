import { once } from 'node:events'
import { createServer } from 'node:http'
import { describe, expect, it } from 'vitest'
import { loadConfig } from '../../../src/config.js'
import { DEFAULT_TIMEOUTS, DsmClient, type DsmTimeouts } from '../../../src/dsm/client.js'
import {
  NasBadResponseError,
  NasTimeoutError,
  QueueOverflowError,
  SessionExpiredError,
  WhitelistError,
} from '../../../src/errors.js'
import { SemaphorePool } from '../../../src/semaphores.js'
import {
  createTransportDouble,
  recordingLogger,
  silentLogger,
  trackConcurrency,
  type ScriptedStep,
} from '../helpers/fakeDsm.js'

interface ClientOverrides {
  timeouts?: Partial<DsmTimeouts>
  semaphores?: SemaphorePool
  logger?: ReturnType<typeof recordingLogger>['logger']
}

function makeClient(steps: ScriptedStep[] = [], overrides: ClientOverrides = {}) {
  const double = createTransportDouble()
  double.enqueue(...steps)
  const config = loadConfig({ NAS_URL: 'https://nas.test:5001', LOG_LEVEL: 'silent' })
  const logger = overrides.logger ?? silentLogger
  const client = new DsmClient({
    config,
    logger,
    transport: double.transport,
    ...(overrides.timeouts !== undefined ? { timeouts: overrides.timeouts } : {}),
    ...(overrides.semaphores !== undefined ? { semaphores: overrides.semaphores } : {}),
  })
  return { client, double }
}

const connectionRefused = (): Error => Object.assign(new Error('connect ECONNREFUSED 10.255.255.1:5001'), { code: 'ECONNREFUSED' })

describe('read-only whitelist — the security boundary (VAL-GW-007)', () => {
  const writeTargets: Array<[string, string]> = [
    ['SYNO.Foto.Browse.Item', 'set'],
    ['SYNO.Foto.Browse.Item', 'delete'],
    ['SYNO.Foto.Browse.Item', 'move'],
    ['SYNO.Foto.Browse.Item', 'rename'],
    ['SYNO.Foto.Browse.Item', 'add_tag'],
    ['SYNO.Foto.Browse.Item', 'remove_tag'],
    ['SYNO.Foto.Browse.Item', 'copy'],
    ['SYNO.Foto.Browse.Album', 'set_cover'],
    ['SYNO.Foto.Browse.Album', 'delete'],
    ['SYNO.Foto.Favorite', 'set'],
    ['SYNO.Foto.DefinitelyNot', 'anything'],
    ['SYNO.FotoTeam.Browse.Item', 'set'],
    ['SYNO.FotoTeam.Browse.Album', 'delete'],
    ['SYNO.FileStation.Upload', 'upload'],
    ['SYNO.API.Auth', 'logout_of_course'],
  ]

  it.each(writeTargets)('%s %s is rejected 403 BEFORE any transport byte', async (api, method) => {
    const { client, double } = makeClient()
    await expect(client.call(api, method, {})).rejects.toBeInstanceOf(WhitelistError)
    expect(double.calls.length).toBe(0)
  })

  it.each([
    ['Browse.Item', 'list_basic_timeline_info'],
    ['Browse.Item', 'list_basic_timeline_info_with_filter'],
    ['Browse.Folder', 'get'],
    ['Browse.Folder', 'count'],
    ['Browse.Diff', 'get'],
    ['Browse.Diff', 'get_version'],
  ])('rejects probe-only %s %s in both spaces before transport', async (api, method) => {
    const { client, double } = makeClient()
    for (const prefix of ['SYNO.Foto.', 'SYNO.FotoTeam.']) {
      await expect(client.call(prefix + api, method, {})).rejects.toBeInstanceOf(WhitelistError)
    }
    expect(double.calls).toHaveLength(0)
  })

  it('allows whitelisted read methods through', async () => {
    const { client, double } = makeClient([
      { kind: 'json', envelope: { success: true, data: { count: 5 } } },
    ])
    await expect(client.call('SYNO.Foto.Browse.Item', 'count_with_filter', {})).resolves.toEqual({ count: 5 })
    expect(double.calls.length).toBe(1)
  })

  it('routes SYNO.FotoTeam.* mirrors through the same read surface', async () => {
    const { client, double } = makeClient([
      { kind: 'json', envelope: { success: true, data: { list: [] } } },
    ])
    await expect(client.call('SYNO.FotoTeam.Browse.Item', 'list', {})).resolves.toEqual({ list: [] })
    expect(double.calls.length).toBe(1)
  })
})

describe('DSM parameter encoding (API_MAP §4.8)', () => {
  it('encodes arrays/objects as JSON literals and scalars plain', async () => {
    const { client, double } = makeClient()
    await client.call('SYNO.Foto.Browse.Item', 'list_with_filter', {
      rating: [1, 2],
      album_id: [7],
      sort_by: 'takentime',
      offset: 0,
      time: [{ start_time: 1, end_time: 2 }],
    })
    expect(double.calls.length).toBe(1)
    const body = double.bodyOf(double.calls[0])
    expect(body.api).toBe('SYNO.Foto.Browse.Item')
    expect(body.method).toBe('list_with_filter')
    expect(body.rating).toBe('[1,2]')
    expect(body.album_id).toBe('[7]')
    expect(body.time).toBe('[{"start_time":1,"end_time":2}]')
    expect(body.sort_by).toBe('takentime')
    expect(body.offset).toBe('0')
  })

  it('sends JSON calls as form-encoded POSTs to entry.cgi with _sid in the query only', async () => {
    const { client, double } = makeClient([
      { kind: 'json', envelope: { success: true, data: {} } },
    ])
    await client.call('SYNO.API.Auth', 'logout', {}, { sid: 'SIDVAL' })
    expect(double.calls[0].path.startsWith('/webapi/entry.cgi')).toBe(true)
    expect(double.calls[0].path).toContain('_sid=SIDVAL')
    expect(double.bodyOf(double.calls[0])._sid).toBeUndefined()
  })
})

describe('envelope + error mapping', () => {
  it('returns `data` on success envelopes', async () => {
    const { client } = makeClient([
      { kind: 'json', envelope: { success: true, data: { count: 12 } } },
    ])
    await expect(client.call('SYNO.Foto.Browse.Item', 'count', {})).resolves.toEqual({ count: 12 })
  })

  it('maps NAS 119 to the 401 session-expiry error (VAL-GW-023)', async () => {
    const { client } = makeClient([
      { kind: 'json', envelope: { success: false, error: { code: 119 } } },
    ])
    await expect(client.call('SYNO.Foto.Browse.Item', 'list', {})).rejects.toBeInstanceOf(SessionExpiredError)
  })

  it('maps Auth login errors to the PRD copy table', async () => {
    const { client } = makeClient([
      { kind: 'json', envelope: { success: false, error: { code: 400 } } },
    ])
    await expect(
      client.call('SYNO.API.Auth', 'login', { account: 'a', passwd: 'p' }),
    ).rejects.toMatchObject({ nasCode: 400, message: '账号或密码不对' })
  })

  it('maps non-JSON / non-2xx NAS responses to a clean 502 (D20)', async () => {
    const { client } = makeClient([
      { kind: 'raw', status: 404, body: '<html>not found</html>', contentType: 'text/html' },
    ])
    await expect(client.call('SYNO.Foto.Thumbnail', 'get', {})).rejects.toBeInstanceOf(NasBadResponseError)
  })

  it('maps ECONNREFUSED to the unreachable error with the exact PRD copy (VAL-GW-024)', async () => {
    const { client } = makeClient([{ kind: 'throw', error: connectionRefused() }])
    await expect(client.call('SYNO.Foto.Browse.Item', 'list', {})).rejects.toMatchObject({
      status: 502,
      message: '连不上 NAS（https://nas.test:5001），检查网关配置',
    })
  })
})

describe('timeouts (VAL-GW-014)', () => {
  it('list-class calls time out at 10s by default and thumb calls at 15s', () => {
    expect(DEFAULT_TIMEOUTS.list).toBe(10_000)
    expect(DEFAULT_TIMEOUTS.thumb).toBe(15_000)
  })

  it('maps an over-deadline response to a clean timeout error, not AbortError', async () => {
    const { client } = makeClient(
      [{ kind: 'json', envelope: { success: true, data: {} }, delayMs: 400 }],
      { timeouts: { list: 50 } },
    )
    const startedAt = Date.now()
    await expect(client.call('SYNO.Foto.Browse.Item', 'list', {})).rejects.toBeInstanceOf(NasTimeoutError)
    expect(Date.now() - startedAt).toBeLessThan(350)
  })
})

describe('semaphore wiring (PRD §6.6)', () => {
  it('list-class concurrency never exceeds the semaphore capacity', async () => {
    const double = createTransportDouble()
    double.setDefault({ success: true, data: {} }, 30)
    const tracked = trackConcurrency(double.transport)
    const client = new DsmClient({
      config: loadConfig({ NAS_URL: 'https://nas.test:5001', LOG_LEVEL: 'silent' }),
      logger: silentLogger,
      transport: tracked.wrapped,
    })
    await Promise.all(
      Array.from({ length: 6 }, () => client.call('SYNO.Foto.Browse.Item', 'list', {})),
    )
    expect(tracked.max()).toBe(2)
  })

  it('surfaces QueueOverflowError when the injected pool overflows', async () => {
    const double = createTransportDouble()
    double.setDefault({ success: true, data: {} }, 100)
    const client = new DsmClient({
      config: loadConfig({ NAS_URL: 'https://nas.test:5001', LOG_LEVEL: 'silent' }),
      logger: silentLogger,
      transport: double.transport,
      semaphores: new SemaphorePool(1, 1, 2),
    })
    const first = client.call('SYNO.Foto.Browse.Item', 'list', {})
    const second = client.call('SYNO.Foto.Browse.Item', 'list', {})
    const third = client.call('SYNO.Foto.Browse.Item', 'list', {})
    await expect(client.call('SYNO.Foto.Browse.Item', 'list', {})).rejects.toBeInstanceOf(QueueOverflowError)
    await Promise.all([first, second, third])
    expect(double.calls.length).toBe(3)
  })
})

describe('binary endpoints — Thumbnail get / Download download (D20/D24)', () => {
  it('binary calls use the kit-verified GET + _sid-in-URL pattern with JSON-literal array params', async () => {
    const { client, double } = makeClient([
      { kind: 'bytes', status: 200, bytes: Buffer.from([0xff, 0xd8]), contentType: 'image/jpeg' },
    ])
    const res = await client.callBinary(
      'SYNO.Foto.Thumbnail',
      'get',
      { id: 260945, cache_key: '260729_1', type: 'unit', size: 'sm' },
      { sid: 'SIDVAL' },
    )
    expect(res.statusCode).toBe(200)
    expect(double.calls.length).toBe(1)
    const call = double.calls[0]
    expect(call.method).toBe('GET')
    expect(call.path.startsWith('/webapi/entry.cgi?')).toBe(true)
    const query = double.queryOf(call)
    expect(query.api).toBe('SYNO.Foto.Thumbnail')
    expect(query.method).toBe('get')
    expect(query.id).toBe('260945')
    expect(query.cache_key).toBe('260729_1')
    expect(query.type).toBe('unit')
    expect(query.size).toBe('sm')
    expect(query._sid).toBe('SIDVAL')
  })

  it('Download unit_id rides as a JSON literal array', async () => {
    const { client, double } = makeClient([
      { kind: 'bytes', status: 200, bytes: Buffer.alloc(4), contentType: 'video/mp4' },
    ])
    await client.callBinary('SYNO.Foto.Download', 'download', { unit_id: [260729] }, { sid: 'SIDVAL' })
    expect(double.queryOf(double.calls[0]).unit_id).toBe('[260729]')
  })

  it('returns the RAW response — no envelope parsing, no status-based guessing (D24)', async () => {
    const { client } = makeClient([
      {
        kind: 'bytes',
        status: 200,
        bytes: Buffer.from(JSON.stringify({ error: { code: 117 }, success: false })),
        contentType: 'application/json',
      },
    ])
    const res = await client.callBinary('SYNO.Foto.Download', 'download', { unit_id: [1] })
    expect(res.statusCode).toBe(200)
    expect(JSON.parse(res.body.toString('utf8'))).toMatchObject({ error: { code: 117 } })
  })

  it('the whitelist still guards binary calls before any transport byte (VAL-GW-007)', async () => {
    const { client, double } = makeClient()
    await expect(
      client.callBinary('SYNO.Foto.Download', 'upload', { unit_id: [1] }),
    ).rejects.toBeInstanceOf(WhitelistError)
    expect(double.calls.length).toBe(0)
  })

  it('binary calls ride the THUMB semaphore — transport concurrency never exceeds 8', async () => {
    const double = createTransportDouble()
    double.setDefault({ success: true, data: {} }, 30)
    const tracked = trackConcurrency(double.transport)
    const client = new DsmClient({
      config: loadConfig({ NAS_URL: 'https://nas.test:5001', LOG_LEVEL: 'silent' }),
      logger: silentLogger,
      transport: tracked.wrapped,
    })
    await Promise.all(
      Array.from({ length: 12 }, () =>
        client.callBinary('SYNO.Foto.Thumbnail', 'get', { id: 1, size: 'sm' }),
      ),
    )
    expect(tracked.max()).toBe(8)
  })

  it('logs binary calls with the thumb class and in-flight counters (VAL-GW-012 evidence)', async () => {
    const rec = recordingLogger()
    const { client } = makeClient(
      [{ kind: 'bytes', status: 200, bytes: Buffer.from([0xff, 0xd8]) }],
      { logger: rec.logger },
    )
    await client.callBinary('SYNO.Foto.Thumbnail', 'get', { id: 1, size: 'sm' }, { sid: 'SIDVAL' })
    const line = rec.records.find((r) => r.api === 'SYNO.Foto.Thumbnail')
    expect(line).toBeDefined()
    expect(line).toMatchObject({ api: 'SYNO.Foto.Thumbnail', method: 'get', klass: 'thumb', result: 'ok' })
    expect('inFlight' in (line ?? {})).toBe(true)
    // Params are names-only, never values — the sid/cache_key stay out:
    expect(JSON.stringify(rec.records)).not.toContain('SIDVAL')
    expect(JSON.stringify(rec.records)).not.toContain('260729_1')
  })

  it('streams Pool responses, forwards range headers, and holds the semaphore through a slow body', async () => {
    let receivedRange: string | undefined
    let receivedIfRange: string | undefined
    const server = createServer((request, response) => {
      const range = request.headers.range
      const ifRange = request.headers['if-range']
      receivedRange = Array.isArray(range) ? range[0] : range
      receivedIfRange = Array.isArray(ifRange) ? ifRange[0] : ifRange
      response.writeHead(206, {
        'content-type': 'video/mp4',
        'content-range': 'bytes 0-10/100',
        'accept-ranges': 'bytes',
      })
      response.write('first')
      setTimeout(() => response.end('second'), 140)
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('test server did not bind TCP')
    const client = new DsmClient({
      config: loadConfig({ NAS_URL: `http://127.0.0.1:${address.port}`, LOG_LEVEL: 'silent' }),
      logger: silentLogger,
    })

    try {
      const started = Date.now()
      const received = await client.callBinaryStream(
        'SYNO.Foto.Download',
        'download',
        { unit_id: [1] },
        { range: 'bytes=0-10', ifRange: '"media-v1"', timeoutMs: 100 },
        async (response) => {
          expect(response.statusCode).toBe(206)
          expect(response.contentRange).toBe('bytes 0-10/100')
          expect(response.acceptRanges).toBe('bytes')
          expect(response.body.length).toBe(0)
          expect(response.bodyStream).toBeDefined()
          const chunks: Buffer[] = []
          for await (const chunk of response.bodyStream!) {
            chunks.push(Buffer.from(chunk))
            if (chunks.length === 1) expect(client.semaphores.thumb.inFlight).toBe(1)
          }
          return Buffer.concat(chunks).toString('utf8')
        },
      )
      expect(received).toBe('firstsecond')
      expect(Date.now() - started).toBeGreaterThan(100) // the deadline ends at headers
      expect(receivedRange).toBe('bytes=0-10')
      expect(receivedIfRange).toBe('"media-v1"')
      expect(client.semaphores.thumb.inFlight).toBe(0)
    } finally {
      await client.close()
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error === undefined ? resolve() : reject(error)))
      })
    }
  })
})

describe('per-call structured logging (PRD §6.6)', () => {
  it('logs api/method/class/duration/result/in-flight without any param or secret', async () => {
    const rec = recordingLogger()
    const { client, double } = makeClient(
      [{ kind: 'json', envelope: { success: true, data: { sid: 'SIDVALUE', did: 'DIDVALUE' } } }],
      { logger: rec.logger },
    )
    await client.login({ account: 'USERVAL', password: 'PWSECRET-x', otp: '987654' })

    const flat = JSON.stringify(rec.records)
    // No credentials, no secrets, no full NAS URL, no params:
    expect(flat).not.toContain('PWSECRET-x')
    expect(flat).not.toContain('987654')
    expect(flat).not.toContain('SIDVALUE')
    expect(flat).not.toContain('DIDVALUE')
    expect(flat).not.toContain('USERVAL')
    expect(flat).not.toContain('https://nas.test:5001')
    expect(flat).not.toContain('passwd')
    expect(flat).not.toContain('otp_code')

    const line = rec.records.find((r) => r.api === 'SYNO.API.Auth')
    expect(line).toBeDefined()
    expect(line).toMatchObject({ api: 'SYNO.API.Auth', method: 'login', result: 'ok' })
    expect(typeof line?.durationMs).toBe('number')
    expect('inFlight' in (line ?? {})).toBe(true)
    expect('queued' in (line ?? {})).toBe(true)
    expect(double.calls.length).toBe(1)
  })

  it('logs whitelist rejections without touching the transport', async () => {
    const rec = recordingLogger()
    const { client, double } = makeClient([], { logger: rec.logger })
    await expect(client.call('SYNO.Foto.Browse.Item', 'set', {})).rejects.toBeInstanceOf(WhitelistError)
    expect(double.calls.length).toBe(0)
    const line = rec.records.find((r) => r.api === 'SYNO.Foto.Browse.Item')
    expect(line).toMatchObject({ result: 'whitelist' })
  })
})

describe('request cancellation and media scheduling', () => {
  it('cancels JSON distinctly from timeout and releases admission exactly once', async () => {
    const logs = recordingLogger()
    const { client, double } = makeClient([
      { kind: 'json', envelope: { success: true, data: {} }, delayMs: 40 },
    ], { logger: logs.logger })
    const controller = new AbortController()
    const pending = client.call('SYNO.Foto.Browse.Item', 'list', {}, { signal: controller.signal })
    await Promise.resolve()
    controller.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    expect(double.calls[0].signal.aborted).toBe(true)
    expect(client.semaphores.list.inFlight).toBe(0)
    expect(logs.records.at(-1)).toMatchObject({ result: 'cancelled', queueMs: expect.any(Number), upstreamMs: expect.any(Number) })
  })

  it('times out queued metadata before invoking transport and removes obsolete work', async () => {
    const { client, double } = makeClient([], { semaphores: new SemaphorePool(1, 8) })
    await client.semaphores.list.acquire()
    await expect(client.call('SYNO.Foto.Browse.Item', 'list', {}, { timeoutMs: 20 })).rejects.toBeInstanceOf(NasTimeoutError)
    expect(double.calls).toHaveLength(0)
    expect(client.semaphores.list.queued).toBe(0)
    expect(client.semaphores.list.inFlight).toBe(1)
    client.semaphores.list.release()
  })

  it('reserves two aggregate media slots for thumbnails while six long transfers are held', async () => {
    const { client, double } = makeClient()
    const releases: Array<() => void> = []
    const streams = Array.from({ length: 7 }, () => client.callBinaryStream(
      'SYNO.Foto.Download', 'download', {}, {}, () => new Promise<void>(resolve => { releases.push(resolve) }),
    ))
    for (let spin = 0; spin < 20; spin++) await Promise.resolve()
    expect(releases).toHaveLength(6)
    expect(client.semaphores.thumb.inFlight).toBe(6)
    expect(client.semaphores.stream.queued).toBe(1)
    await Promise.all([
      client.callBinary('SYNO.Foto.Thumbnail', 'get'),
      client.callBinary('SYNO.Foto.Thumbnail', 'get'),
    ])
    expect(double.calls).toHaveLength(8)
    expect(client.semaphores.thumb.inFlight).toBe(6)
    releases.splice(0).forEach(release => release())
    for (let spin = 0; spin < 30; spin++) await Promise.resolve()
    expect(releases).toHaveLength(1)
    releases[0]()
    await Promise.all(streams)
    expect(client.semaphores.thumb.inFlight).toBe(0)
    expect(client.semaphores.stream.inFlight).toBe(0)
  })
})

it('aborting a live streamed body closes the upstream and releases both media gates', async () => {
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'video/mp4' })
    response.write('first')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('test server failed to listen')
  const client = new DsmClient({
    config: loadConfig({ NAS_URL: `http://127.0.0.1:${address.port}`, LOG_LEVEL: 'silent' }),
    logger: silentLogger,
  })
  const controller = new AbortController()
  try {
    const transfer = client.callBinaryStream('SYNO.Foto.Download', 'download', {}, { signal: controller.signal }, async response => {
      for await (const chunk of response.bodyStream!) {
        expect(Buffer.from(chunk).toString()).toBe('first')
        expect(client.semaphores.thumb.inFlight).toBe(1)
        expect(client.semaphores.stream.inFlight).toBe(1)
        controller.abort()
      }
    })
    await expect(transfer).rejects.toMatchObject({ name: 'AbortError' })
    expect(client.semaphores.thumb.inFlight).toBe(0)
    expect(client.semaphores.stream.inFlight).toBe(0)
  } finally {
    controller.abort()
    await client.close()
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  }
})
