import {
  AuthError,
  GatewayError,
  NasApiError,
  NasTimeoutError,
  NasUnreachableError,
  SessionExpiredError,
  authErrorFor,
} from '../errors.js'
import { canonicalApi } from './whitelist.js'

const AUTH_API = 'SYNO.API.Auth'

/** Socket/TLS-level codes that mean "cannot talk to the NAS". */
const CONNECT_CODES = new Set([
  'ENOTFOUND',
  'ECONNREFUSED',
  'ECONNRESET',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ETIMEDOUT',
  'EPROTO',
  'EAI_AGAIN',
  'UND_ERR_CONNECT_FAILED',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_SOCKET',
  'CERT_HAS_EXPIRED',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'ERR_TLS_CERT_ALTNAME_INVALID',
])

/**
 * Maps a raw transport failure to a mapped gateway error. The cause is kept
 * on the error object for internal context but its text is NEVER logged or
 * sent — the client only sees the PRD copy (VAL-GW-024).
 */
export function classifyTransportError(err: unknown, nasUrl: string): GatewayError {
  const shaped = err as { name?: string; code?: string } | null
  const name = shaped?.name ?? ''
  if (name === 'AbortError' || name === 'TimeoutError') return new NasTimeoutError(err)
  return new NasUnreachableError(nasUrl, err)
}

export function isConnectError(err: unknown): boolean {
  const shaped = err as { code?: string; name?: string } | null
  return shaped?.code !== undefined && CONNECT_CODES.has(shaped.code)
}

/**
 * Maps a NAS envelope error code to the gateway error:
 * 119 → 401 (session expiry); Auth 400–407 → the PRD §5.1 copy table.
 * Photos-layer codes stay wrapped (NasApiError) for per-API mapping at the
 * read endpoints (API_MAP §4.9).
 */
export function errorForNasCode(api: string, method: string, code: number): GatewayError {
  if (code === 119) return new SessionExpiredError()
  if (canonicalApi(api) === AUTH_API) {
    const mapped = authErrorFor(code)
    return mapped instanceof AuthError ? mapped : new AuthError(code, '登录失败，请稍后重试', 502)
  }
  return new NasApiError(api, method, code)
}
