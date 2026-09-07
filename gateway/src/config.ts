/**
 * Gateway configuration from environment variables (PRD §8.5).
 * All packages read config from process.env — no config files, ever.
 */

export interface GatewayConfig {
  /** NAS base URL, e.g. https://192.168.1.10:5001 */
  nasUrl: string
  nasTlsInsecure: boolean
  nasCaFile?: string
  port: number
  /** Required when NODE_ENV=production; dev may omit it (auto-generated later, with a logged warning). */
  sessionSecret?: string
  thumbConcurrency: number
  listConcurrency: number
  facetTtl: number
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

export function loadConfig(env: Record<string, string | undefined> = process.env): GatewayConfig {
  const nasUrl = env.NAS_URL
  if (!nasUrl) {
    throw new Error('NAS_URL is required (PRD §8.5), e.g. https://192.168.1.10:5001')
  }

  const sessionSecret = env.SESSION_SECRET
  if (env.NODE_ENV === 'production' && !sessionSecret) {
    throw new Error('SESSION_SECRET is required when NODE_ENV=production (PRD §8.5)')
  }

  return {
    nasUrl,
    nasTlsInsecure: parseBool(env.NAS_TLS_INSECURE, false),
    nasCaFile: env.NAS_CA_FILE || undefined,
    port: parsePort(env.PORT),
    sessionSecret,
    thumbConcurrency: parsePositiveInt(env.THUMB_CONCURRENCY, 8),
    listConcurrency: parsePositiveInt(env.LIST_CONCURRENCY, 2),
    facetTtl: parsePositiveInt(env.FACET_TTL, 600),
    logLevel: env.LOG_LEVEL || 'info',
  }
}
