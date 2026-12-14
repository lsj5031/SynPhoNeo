/**
 * Minimal dependency-free CDP client for the PERF measurement scripts
 * (PRD §6.7 / §1.1 — docs/PERF.md procedures).
 *
 * Launches the Playwright-cached "Chrome for Testing" headless build, speaks
 * raw Chrome DevTools Protocol over the Node 22 built-in WebSocket, and
 * exposes the primitives the validation contract names: Network cache control,
 * Emulation.setDeviceMetricsOverride, HeapProfiler.collectGarbage, raw mouse /
 * key input, screenshots, and Runtime.evaluate. agent-browser wraps the same
 * engine for interactive verification; these scripts need the CDP-only
 * primitives (forced GC, cache disabling) the page-level eval cannot reach.
 */

import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, readFileSync, existsSync, writeFileSync, mkdirSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

const CHROME_CANDIDATES = [
  join(homedir(), 'Library/Caches/ms-playwright/chromium-1234/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'),
  join(homedir(), 'Library/Caches/ms-playwright/chromium-1228/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
]

export interface ChromeProcess {
  proc: ChildProcess
  port: number
  close: () => Promise<void>
  userDataDir: string
}

export async function launchChrome(headless = true): Promise<ChromeProcess> {
  const bin = process.env.SPN_PERF_CHROME ?? CHROME_CANDIDATES.find((p) => existsSync(p))
  if (bin === undefined) throw new Error('no Chrome/Chromium binary found')
  const userDataDir = mkdtempSync(join(tmpdir(), 'spn-perf-chrome-'))
  const args = [
    `--remote-debugging-port=0`,
    `--user-data-dir=${userDataDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows',
    '--window-size=1920,1080',
    // --headless=new: the old headless mode hangs Page.captureScreenshot on
    // the 300k-px timeline layout (measured 2026-09-09; new mode captures in
    // ~30ms). agent-browser/Playwright ships the same new headless engine.
    headless ? '--headless=new' : '',
    'about:blank',
  ].filter((a) => a !== '')
  const proc = spawn(bin, args, { stdio: 'ignore' })
  const portFile = join(userDataDir, 'DevToolsActivePort')
  let port = 0
  for (let waited = 0; waited < 20_000; waited += 250) {
    await sleep(250)
    if (existsSync(portFile)) {
      port = Number(readFileSync(portFile, 'utf8').split('\n')[0])
      if (Number.isFinite(port) && port > 0) break
    }
    if (proc.exitCode !== null) throw new Error(`chrome exited early: ${proc.exitCode}`)
  }
  if (port === 0) throw new Error('chrome did not write DevToolsActivePort in time')
  return {
    proc,
    port,
    userDataDir,
    close: async () => {
      proc.kill('SIGTERM')
      await new Promise<void>((resolve) => {
        const t = setTimeout(() => {
          proc.kill('SIGKILL')
          resolve()
        }, 3000)
        proc.once('exit', () => {
          clearTimeout(t)
          resolve()
        })
      })
    },
  }
}

// Bound on every CDP command. The loaded timeline page stalls individual
// renderer commands for minutes (observed on this box, 2026-09-09); a stuck
// command must fail the run loudly instead of hanging it silently.
const CMD_TIMEOUT_MS = 30_000

type EventListener = (params: unknown) => void

interface Pending {
  resolve: (value: unknown) => void
  reject: (err: Error) => void
  method: string
}

export class Cdp {
  private ws: WebSocket
  private nextId = 1
  private pending = new Map<number, Pending>()
  private listeners = new Map<string, Set<EventListener>>()
  public readonly sent: string[] = [] // CDP command transcript (VAL-PERF-003 evidence)

  private constructor(ws: WebSocket) {
    this.ws = ws
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data)) as {
        id?: number
        method?: string
        params?: unknown
        error?: { message: string }
      }
      if (typeof msg.id === 'number') {
        const p = this.pending.get(msg.id)
        if (p !== undefined) {
          this.pending.delete(msg.id)
          if (msg.error !== undefined) p.reject(new Error(`${p.method}: ${msg.error.message}`))
          else p.resolve((msg as { result?: unknown }).result)
        }
        return
      }
      if (typeof msg.method === 'string') {
        const set = this.listeners.get(msg.method)
        if (set !== undefined) for (const fn of set) fn(msg.params)
      }
    })
  }

  static async connect(port: number, targetPath = '/devtools/page'): Promise<Cdp> {
    // Pick the (single) page target exposed by the fresh profile.
    const list = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as Array<{
      type: string
      webSocketDebuggerUrl: string
      url: string
    }>
    const page = list.find((t) => t.type === 'page')
    if (page === undefined) throw new Error('no page target — targetPath ignored: ' + targetPath)
    const ws = new WebSocket(page.webSocketDebuggerUrl)
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener('open', () => resolve(), { once: true })
      ws.addEventListener('error', () => reject(new Error('ws error')), { once: true })
    })
    return new Cdp(ws)
  }

  on(event: string, fn: EventListener): void {
    let set = this.listeners.get(event)
    if (set === undefined) {
      set = new Set()
      this.listeners.set(event, set)
    }
    set.add(fn)
  }

  send<T = unknown>(method: string, params: Record<string, unknown> = {}, timeoutMs: number = CMD_TIMEOUT_MS): Promise<T> {
    const id = this.nextId++
    this.sent.push(method)
    const msg = JSON.stringify({ id, method, params })
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`CDP ${method} timed out after ${timeoutMs}ms (renderer stalled)`))
      }, timeoutMs)
      this.pending.set(id, {
        resolve: (value: unknown) => {
          clearTimeout(timer)
          resolve(value as T)
        },
        reject: (err: Error) => {
          clearTimeout(timer)
          reject(err)
        },
        method,
      })
      this.ws.send(msg)
    })
  }

  /** Runtime.evaluate with returnByValue; throws on JS exceptions. */
  async evaluate<T = unknown>(expression: string, timeoutMs: number = CMD_TIMEOUT_MS): Promise<T> {
    const res = await this.send<{ result: { value?: T }; exceptionDetails?: unknown }>(
      'Runtime.evaluate',
      {
        expression,
        returnByValue: true,
        awaitPromise: true,
      },
      timeoutMs,
    )
    if (res.exceptionDetails !== undefined) {
      throw new Error(`evaluate failed: ${JSON.stringify(res.exceptionDetails).slice(0, 400)}`)
    }
    return res.result.value as T
  }

  async screenshot(path: string): Promise<void> {
    // captureScreenshot is the one CDP command observed to hang on the loaded
    // timeline page (old headless). Bound it so a stuck capture never blocks
    // the run; the measurement data never depends on the screenshot.
    const res = (await Promise.race([
      this.send<{ data: string }>('Page.captureScreenshot', { format: 'png' }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Page.captureScreenshot timed out (15s)')), 15_000),
      ),
    ])) as { data: string }
    mkdirSync(join(path, '..'), { recursive: true })
    writeFileSync(path, Buffer.from(res.data, 'base64'))
  }

  async close(): Promise<void> {
    this.ws.close()
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}
