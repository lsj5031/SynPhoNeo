import { Writable } from 'node:stream'
import type { DsmTransport, DsmTransportRequest } from '../../../src/dsm/client.js'
import type { LoggerLike } from '../../../src/log.js'

/**
 * Transport-level test double (architecture §7 — the "dsm/calls boundary").
 * NOT a fake DSM product: it is a dumb scripted HTTP boundary used to prove
 * client behavior (whitelist, encoding, timeouts, error mapping) without any
 * NAS. Recorded requests are test-internal and never logged.
 */

export type ScriptedStep =
  | { kind: 'json'; status?: number; envelope: unknown; delayMs?: number }
  | { kind: 'raw'; status: number; body: string; contentType?: string; delayMs?: number }
  /** Binary endpoint responses (Thumbnail/Download): arbitrary raw bytes. */
  | {
      kind: 'bytes'
      status: number
      bytes: Buffer
      contentType?: string
      disposition?: string
      contentLength?: string
      contentRange?: string
      acceptRanges?: string
      etag?: string
      lastModified?: string
      delayMs?: number
    }
  | { kind: 'throw'; error: unknown; delayMs?: number }

export interface TransportDouble {
  transport: DsmTransport
  /** Every transport invocation, in order. */
  calls: DsmTransportRequest[]
  enqueue(...steps: ScriptedStep[]): void
  /** Response used when the script queue is empty. */
  setDefault(envelope: unknown, delayMs?: number): void
  bodyOf(req: DsmTransportRequest): Record<string, string>
  /** Query params of the request (binary endpoints ride GET URLs). */
  queryOf(req: DsmTransportRequest): Record<string, string>
}

export function createTransportDouble(): TransportDouble {
  const calls: DsmTransportRequest[] = []
  const queue: ScriptedStep[] = []
  let defaultStep: ScriptedStep = { kind: 'json', envelope: { success: true, data: {} } }

  const transport: DsmTransport = async (req) => {
    calls.push(req)
    const step = queue.shift() ?? defaultStep
    if (step.kind === 'throw') {
      if (step.delayMs) await sleep(step.delayMs)
      throw step.error
    }
    if (step.delayMs) await sleep(step.delayMs)
    if (step.kind === 'raw') {
      return {
        statusCode: step.status,
        body: Buffer.from(step.body, 'utf8'),
        contentType: step.contentType,
      }
    }
    if (step.kind === 'bytes') {
      return {
        statusCode: step.status,
        body: step.bytes,
        contentType: step.contentType,
        contentDisposition: step.disposition,
        contentLength: step.contentLength,
        contentRange: step.contentRange,
        acceptRanges: step.acceptRanges,
        etag: step.etag,
        lastModified: step.lastModified,
      }
    }
    return {
      statusCode: step.status ?? 200,
      body: Buffer.from(JSON.stringify(step.envelope), 'utf8'),
      contentType: 'application/json',
    }
  }

  return {
    transport,
    calls,
    enqueue: (...steps) => queue.push(...steps),
    setDefault: (envelope, delayMs) => {
      defaultStep = { kind: 'json', envelope, delayMs }
    },
    bodyOf: (req) => Object.fromEntries(new URLSearchParams(req.body)),
    queryOf: (req) => {
      const q = req.path.indexOf('?')
      return Object.fromEntries(new URLSearchParams(q >= 0 ? req.path.slice(q + 1) : ''))
    },
  }
}

/** Counts concurrent in-flight transport calls (semaphore observability). */
export function trackConcurrency(transport: DsmTransport): { wrapped: DsmTransport; max: () => number } {
  let current = 0
  let max = 0
  const wrapped: DsmTransport = async (req) => {
    current += 1
    max = Math.max(max, current)
    try {
      return await transport(req)
    } finally {
      current -= 1
    }
  }
  return { wrapped, max: () => max }
}

export const silentLogger: LoggerLike = { info: () => {}, warn: () => {}, error: () => {} }

export function recordingLogger(): { logger: LoggerLike; records: Array<Record<string, unknown>> } {
  const records: Array<Record<string, unknown>> = []
  const push = (obj: Record<string, unknown>) => {
    records.push(obj)
  }
  const logger: LoggerLike = { info: push, warn: push, error: push }
  return { logger, records }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms)
  })
}

/** pino writes newline-delimited JSON to the given sink — capture it. */
export function captureLogs(): {
  stream: NodeJS.WritableStream
  raw: () => string[]
  lines: () => Array<Record<string, unknown>>
  text: () => string
} {
  const raw: string[] = []
  const stream = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      raw.push(chunk.toString())
      callback()
    },
  })
  return {
    stream,
    raw: () => raw,
    lines: () =>
      raw
        .flatMap((chunk) => chunk.split('\n'))
        .filter((line) => line.trim() !== '')
        .map((line) => JSON.parse(line) as Record<string, unknown>),
    text: () => raw.join(''),
  }
}
