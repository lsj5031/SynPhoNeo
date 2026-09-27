/**
 * Gateway session bootstrap for PERF runs: login once (TOTP, window-walk
 * per library/synology-api.md), return the signed `spn_session` cookie value
 * for CDP Network.setCookie injection. Never prints or persists credentials.
 */

import { loadNasConfig } from '../config.js'
import { windowCodes } from '../totpCore.js'

export interface GatewaySession {
  cookieValue: string
  account: string
}


const LOGIN_ATTEMPTS = 3 // window rolls to survive single-use TOTP consumption

// Last-issued session, so the run teardown can log it out (NAS discipline:
// an unlogged-out session occupies a concurrent-session slot and can block
// later logins — library/synology-api.md).
let currentCookie: string | null = null

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

/** Seconds until the next 30 s TOTP window boundary (code roll). */
async function waitForWindowRoll(): Promise<void> {
  await sleep(30_000 - (Date.now() % 30_000) + 250)
}

export async function loginGateway(gatewayUrl: string): Promise<GatewaySession> {
  // Lockout discipline (2026-09-10): a caller-supplied SPN_SESSION_COOKIE is
  // REUSED — one DSM login total across all subcommands. Every rejected TOTP
  // window code is a failed DSM login, and repeated fresh logins tripped the
  // DSM auto-block during the D33 re-measurement; the caller that owns the
  // session logs it out when the whole run is done.
  const reused = process.env.SPN_SESSION_COOKIE
  if (reused !== undefined && reused !== '') {
    return { cookieValue: reused, account: 'reused-session' }
  }
  const config = loadNasConfig()
  let lastErr = 'unknown'
  for (let attempt = 0; attempt < LOGIN_ATTEMPTS; attempt++) {
    const codes = windowCodes(config.totpSecret)
    for (const { code } of codes) {
      const res = await fetch(`${gatewayUrl}/api/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ account: config.account, password: config.password, otp: code }),
      })
      if (res.status === 204) {
        const raw = res.headers.get('set-cookie') ?? ''
        const match = /spn_session=([^;]+)/.exec(raw)
        if (match === null) throw new Error('login 204 but no spn_session cookie in response')
        currentCookie = match[1]
        return { cookieValue: match[1], account: config.account }
      }
      lastErr = `status ${res.status}`
      // 404 = TOTP window rejected (single-use codes) — try the next window.
      if (res.status !== 404) break
    }
    if (attempt < LOGIN_ATTEMPTS - 1) await waitForWindowRoll()
  }
  throw new Error(`gateway login failed after ${LOGIN_ATTEMPTS} window rolls: ${lastErr}`)
}

/** Best-effort logout of the last issued gateway session (run teardown). */
export async function logoutGateway(gatewayUrl: string): Promise<void> {
  // SPN_SESSION_COOKIE outlives one subcommand (see loginGateway) — never
  // torn down by a per-invocation finally.
  if (process.env.SPN_SESSION_COOKIE !== undefined && process.env.SPN_SESSION_COOKIE !== '') {
    currentCookie = null
    return
  }
  if (currentCookie === null) return
  try {
    await fetch(`${gatewayUrl}/api/logout`, {
      method: 'POST',
      headers: { cookie: `spn_session=${currentCookie}` },
    })
  } catch {
    // best-effort: the gateway tears its session down regardless
  }
  currentCookie = null
}

export async function gatewayHealthy(gatewayUrl: string): Promise<boolean> {
  try {
    const res = await fetch(`${gatewayUrl}/health`)
    return res.ok
  } catch {
    return false
  }
}
