/**
 * Gateway configuration from environment variables (PRD §8.5).
 * All packages read config from process.env — no config files, ever.
 */

import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export interface GatewayConfig {
  /** NAS base URL, e.g. https://192.168.1.10:5001 */
  nasUrl: string
  nasTlsInsecure: boolean
  nasCaFile?: string
  port: number
  /** Resolved from SESSION_SECRET or SESSION_SECRET_FILE; required in production/persistent stores. */
  sessionSecret?: string
  sessionFile?: string
  thumbConcurrency: number
  listConcurrency: number
  /** D33: thumb-byte LRU budget in MB (0 disables the cache). */
  thumbCacheMb: number
  facetTtl: number
  /** Bucket cache TTL in seconds — must sit at/below the frontend's 60s
   *  refresh so a re-pull can observe library changes (PRD §5.2, VAL-TL-012). */
  bucketTtl: number
  /** Session idle TTL in seconds (sliding) + hard LRU size cap — the store
   *  is bounded so abandoned sessions cannot grow memory (misc-gateway-nits #2). */
  sessionTtl: number
  sessionMax: number
  logLevel: string
}

function parseBool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === '') return fallback
  return value === 'true' || value === '1'
}

function parsePort(value: string | undefined): number {
  const port = Number(value)
  if (!value || !Number.isInteger(port) || port < 1 || port > 65535) return 3100
  return port
}

function parsePositiveInt(value: string | undefined, fallback: number): number {
  const n = Number(value)
  if (!value || !Number.isInteger(n) || n < 1) return fallback
  return n
}

/** Like parsePositiveInt but 0 is a meaningful value (D33: cache disabled). */
function parseNonNegativeInt(value: string | undefined, fallback: number): number {
  const n = Number(value)
  if (!value || !Number.isInteger(n) || n < 0) return fallback
  return n
}

/**
 * Dev restart stability (VAL-CROSS-002): the remembered-device cookie is
 * SIGNED with the session secret — a per-process random secret would make
 * every signature unverifiable after a gateway restart, forever breaking the
 * password-only re-login journey. When SESSION_SECRET is absent, the
 * secret loads from — or is generated once into — SESSION_SECRET_FILE.
 * Production requires a resolved secret, including one supplied by this file (PRD §8.5).
 */
function resolveSessionSecret(env: Record<string, string | undefined>): string | undefined {
  if (env.SESSION_SECRET) return env.SESSION_SECRET
  const file = env.SESSION_SECRET_FILE
  if (!file) return undefined
  try {
    const existing = readFileSync(file, 'utf8').trim()
    if (existing !== '') return existing
  } catch {
    // Not there yet — generate once and persist below.
  }
  const generated = randomBytes(32).toString('base64url')
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, generated, { mode: 0o600 })
  return generated
}

export function loadConfig(env: Record<string, string | undefined> = process.env): GatewayConfig {
  const nasUrl = env.NAS_URL
  if (!nasUrl) {
    throw new Error('NAS_URL is required (PRD §8.5), e.g. https://192.168.1.10:5001')
  }

  const sessionSecret = resolveSessionSecret(env)
  if (env.NODE_ENV === 'production' && !sessionSecret) {
    throw new Error('SESSION_SECRET is required when NODE_ENV=production (PRD §8.5)')
  }

  if (env.SESSION_STORE_FILE && !sessionSecret) throw new Error('Session persistence requires SESSION_SECRET or SESSION_SECRET_FILE')

  return {
    nasUrl,
    nasTlsInsecure: parseBool(env.NAS_TLS_INSECURE, false),
    nasCaFile: env.NAS_CA_FILE || undefined,
    port: parsePort(env.PORT),
    sessionSecret,
    sessionFile: env.SESSION_STORE_FILE || undefined,
    // Session-store bounds (misc-gateway-nits #2): abandoned sessions must
    // not grow memory unbounded. Sliding TTL in seconds (default 24 h — the
    // NAS sid itself expires well before this) + hard size cap (LRU eviction).
    sessionTtl: parsePositiveInt(env.SESSION_TTL, 86_400),
    sessionMax: parsePositiveInt(env.SESSION_MAX, 1000),
    thumbConcurrency: parsePositiveInt(env.THUMB_CONCURRENCY, 8),
    listConcurrency: parsePositiveInt(env.LIST_CONCURRENCY, 2),
    // D33 thumb-byte LRU cache budget in MB. 0 disables (every thumb hits the
    // NAS); parse must accept 0, unlike the positive-int knobs above.
    thumbCacheMb: parseNonNegativeInt(env.THUMB_CACHE_MB, 64),
    facetTtl: parsePositiveInt(env.FACET_TTL, 600),
    bucketTtl: parsePositiveInt(env.BUCKET_TTL, 30),
    logLevel: env.LOG_LEVEL || 'info',
  }
}
