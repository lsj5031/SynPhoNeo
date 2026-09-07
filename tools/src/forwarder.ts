/**
 * Tiny Node TCP forwarder — NAS_URL front-door for the case-13 "NAS down
 * mid-session" validation (library/user-testing.md).
 *
 *   node dist/forwarder.js [--listen 3150] [--target http://<host>:<port>]
 *
 * The gateway runs with NAS_URL pointing at this forwarder; the forwarder
 * pipes raw TCP to the real NAS. Killing the forwarder (by PID) simulates a
 * NAS outage WITHOUT touching the real hardware.
 *
 * The listen port stays inside the mission's 3100–3199 service band.
 */

import { createServer, connect as tcpConnect, type Socket } from 'node:net'

export const DEFAULT_LISTEN_PORT = 3150

export interface ForwarderArgs {
  listenPort: number
  targetHost: string
  targetPort: number
}

/** Parses `http(s)://host[:port]` into target host/port (default: 5000 http / 5001 https). */
export function parseTargetUrl(url: string): { host: string; port: number } {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new Error(`invalid --target URL: ${url.replace(/\/\/\S+/, '<redacted>')}`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('--target must be an http(s) URL')
  }
  const host = parsed.hostname
  if (!host) throw new Error('--target URL has no host')
  const port = parsed.port
    ? Number(parsed.port)
    : parsed.protocol === 'https:' ? 5001 : 5000
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('invalid target port')
  return { host, port }
}

/** Validates the listen port (mission band 3100–3199 unless explicitly allowed). */
export function validateListenPort(port: number): number {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error('--listen must be an integer in 1024..65535')
  }
  return port
}

export function parseArgs(argv: string[], nasUrl?: string): ForwarderArgs {
  let listenPort = DEFAULT_LISTEN_PORT
  let target: string | undefined
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!
    if (a === '--listen') listenPort = Number(argv[++i])
    else if (a === '--target') target = argv[++i]
    else throw new Error(`unknown option: ${a}`)
  }
  if (target === undefined) {
    if (!nasUrl) throw new Error('no --target and no NAS_URL configured')
    target = nasUrl
  }
  validateListenPort(listenPort)
  const { host, port } = parseTargetUrl(target)
  return { listenPort, targetHost: host, targetPort: port }
}

export function startForwarder(args: ForwarderArgs, log: (msg: string) => void = console.log): { server: ReturnType<typeof createServer>; port: () => number | undefined } {
  const server = createServer((client: Socket) => {
    const upstream = tcpConnect({ host: args.targetHost, port: args.targetPort }, () => {
      log('connection piped')
    })
    client.pipe(upstream)
    upstream.pipe(client)
    const close = (): void => {
      client.destroy()
      upstream.destroy()
    }
    client.on('error', close)
    upstream.on('error', close)
    client.on('close', () => upstream.destroy())
    upstream.on('close', () => client.destroy())
  })
  server.listen(args.listenPort, '127.0.0.1')
  server.on('listening', () => {
    const address = server.address()
    const boundPort = typeof address === 'object' && address !== null ? address.port : undefined
    log(`forwarder listening on 127.0.0.1:${boundPort ?? args.listenPort} → ${args.targetHost}:${args.targetPort}`)
    log('kill this process (by PID) to simulate the NAS being down.')
  })
  return {
    server,
    port: () => {
      const address = server.address()
      return typeof address === 'object' && address !== null ? address.port : undefined
    },
  }
}

async function main(): Promise<void> {
  const { loadNasConfig } = await import('./config.js')
  let nasUrl: string | undefined
  try {
    nasUrl = loadNasConfig().nasUrl
  } catch {
    nasUrl = undefined // --target given explicitly
  }
  const args = parseArgs(process.argv.slice(2), nasUrl)
  startForwarder(args)
}

// Run only as CLI (not under vitest).
if (process.env['VITEST'] === undefined) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err)
    process.exit(1)
  })
}
