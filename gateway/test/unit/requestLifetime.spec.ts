import { request as httpRequest } from 'node:http'
import { describe, expect, it } from 'vitest'
import { loadConfig } from '../../src/config.js'
import { buildApp } from '../../src/server.js'
import { SESSION_COOKIE } from '../../src/sessions.js'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

describe('HTTP request lifetime', () => {
  it('disconnecting an actual HTTP metadata client aborts its upstream and releases its slot', async () => {
    const started = deferred<AbortSignal>()
    const stopped = deferred<void>()
    const app = buildApp(loadConfig({ NAS_URL: 'https://unused.test', LOG_LEVEL: 'silent' }), {
      dsmTransport: async ({ signal }) => {
        started.resolve(signal)
        return new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => { stopped.resolve(); reject(signal.reason) }, { once: true })
        })
      },
    })
    const cookie = app.sessions.createSession({ sid: 'TEST-SID' })
    const origin = await app.listen({ host: '127.0.0.1', port: 0 })
    const request = httpRequest(`${origin}/api/items`, {
      method: 'POST', headers: { cookie: `${SESSION_COOKIE}=${cookie}`, 'content-type': 'application/json' },
    })
    request.on('error', () => {})
    request.end('{}')
    try {
      const signal = await started.promise
      expect(app.dsm.semaphores.list.inFlight).toBe(1)
      request.destroy()
      await stopped.promise
      await new Promise(resolve => setImmediate(resolve))
      expect(signal.aborted).toBe(true)
      expect(app.dsm.semaphores.list.inFlight).toBe(0)
      expect(app.dsm.semaphores.list.queued).toBe(0)
    } finally {
      request.destroy()
      await app.close()
    }
  })

  it('one HTTP bucket consumer may leave while another receives the single shared result', async () => {
    const started = deferred<AbortSignal>()
    const completed = deferred<void>()
    const joined = deferred<void>()
    let calls = 0
    let requests = 0
    const app = buildApp(loadConfig({ NAS_URL: 'https://unused.test', LOG_LEVEL: 'silent' }), {
      dsmTransport: async ({ signal }) => {
        calls += 1
        started.resolve(signal)
        await completed.promise
        return { statusCode: 200, body: Buffer.from(JSON.stringify({ success: true, data: { section: [] } })) }
      },
    })
    app.addHook('preHandler', async () => { if (++requests === 2) joined.resolve() })
    const cookie = app.sessions.createSession({ sid: 'TEST-SID' })
    const origin = await app.listen({ host: '127.0.0.1', port: 0 })
    const headers = { cookie: `${SESSION_COOKIE}=${cookie}`, 'content-type': 'application/json' }
    const first = httpRequest(`${origin}/api/buckets`, { method: 'POST', headers })
    first.on('error', () => {})
    first.end('{}')
    try {
      const signal = await started.promise
      const second = fetch(`${origin}/api/buckets`, { method: 'POST', headers, body: '{}' })
      await joined.promise
      await new Promise(resolve => setImmediate(resolve))
      first.destroy()
      await new Promise(resolve => setImmediate(resolve))
      expect(signal.aborted).toBe(false)
      completed.resolve()
      expect(await (await second).json()).toEqual([])
      expect(calls).toBe(1)
    } finally {
      first.destroy()
      completed.resolve()
      await app.close()
    }
  })
})
