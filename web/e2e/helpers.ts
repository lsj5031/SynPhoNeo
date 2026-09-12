import { createHmac } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, type Page } from '@playwright/test'

/**
 * Shared helpers for the real-surface E2E suite (audit issue 9: replace the
 * placeholder `test/integration/smoke.spec.ts` with a documented, repeatable
 * browser command).
 *
 * The suite needs a REAL gateway + NAS session. Credentials come from the
 * environment (`.env.nas` supplies `NAS_*`); when no account/password is
 * present the specs SKIP, so the default workspace `pnpm test` never depends
 * on a NAS. See README "End-to-end (browser) tests".
 */

/** Web surface under test — the vite dev server, or the built single-port server. */
export const WEB_URL = process.env.E2E_WEB_URL ?? 'http://localhost:3101'

/** 1920×1080, matching the recorded PERF/acceptance conditions (PRD §1.1). */
export const VIEWPORT = { width: 1920, height: 1080 }

export interface Credentials {
  account: string
  password: string
  otp?: string
}

/**
 * Credentials for the campaign. `otp` is only set when `E2E_NAS_OTP` is given
 * explicitly; otherwise the two-step code is generated on demand by
 * `freshTotp()` (never ahead of time — that is what keeps it from being
 * replayed across the campaign's logins).
 */
export function credentials(): Credentials | null {
  const account = process.env.E2E_NAS_ACCOUNT?.trim() ?? ''
  const password = process.env.E2E_NAS_PASSWORD ?? ''
  if (account === '' || password === '') return null
  const otp = process.env.E2E_NAS_OTP
  return { account, password, ...(otp !== undefined && otp !== '' ? { otp } : {}) }
}

/** An optional second authorized account for the account-switch journey. */
export function secondCredentials(): Credentials | null {
  const account = process.env.E2E_NAS_ACCOUNT_2?.trim() ?? ''
  const password = process.env.E2E_NAS_PASSWORD_2 ?? ''
  if (account === '' || password === '') return null
  const otp = process.env.E2E_NAS_OTP_2
  return { account, password, ...(otp !== undefined && otp !== '' ? { otp } : {}) }
}

/** RFC 6238 TOTP for the CURRENT window (debug/reference). null without a secret. */
export function totp(secret: string | undefined): string | null {
  const trimmed = secret?.replace(/\s+/g, '').toUpperCase()
  if (trimmed === undefined || trimmed === '') return null
  return totpForWindow(base32Decode(trimmed), currentWindow())
}

/**
 * Records the TOTP window last consumed by a login, on disk so it survives a
 * Playwright worker restart within the run.
 */
const TOTP_WINDOW_STATE = join(tmpdir(), 'spn-e2e-totp-window')

function currentWindow(): number {
  return Math.floor(Date.now() / 1000 / 30)
}

function readLastWindow(): number {
  try {
    const value = Number(readFileSync(TOTP_WINDOW_STATE, 'utf8'))
    return Number.isFinite(value) ? value : 0
  } catch {
    return 0
  }
}

/**
 * A fresh two-step code from `NAS_TOTP_SECRET` that was NOT already used by an
 * earlier login. The NAS rejects a replayed code, and repeated failures trip
 * its auto-block, so when the current 30 s window was already consumed this
 * waits for the next one instead of reusing it.
 */
export async function freshTotp(): Promise<string> {
  const secret = process.env.NAS_TOTP_SECRET
  const trimmed = secret?.replace(/\s+/g, '').toUpperCase()
  if (trimmed === undefined || trimmed === '') {
    throw new Error('the NAS demanded a two-step code — set E2E_NAS_OTP or NAS_TOTP_SECRET')
  }
  const key = base32Decode(trimmed)
  const last = readLastWindow()
  let window = currentWindow()
  if (window <= last) {
    await delay((last + 1) * 30_000 - Date.now() + 750)
    window = Math.max(currentWindow(), last + 1)
  }
  writeFileSync(TOTP_WINDOW_STATE, String(window))
  return totpForWindow(key, window)
}

function totpForWindow(key: Buffer, window: number): string {
  const message = Buffer.alloc(8)
  message.writeBigUInt64BE(BigInt(window))
  const digest = createHmac('sha1', key).update(message).digest()
  const offset = digest[digest.length - 1] & 0x0f
  const binary =
    ((digest[offset] & 0x7f) << 24) |
    (digest[offset + 1] << 16) |
    (digest[offset + 2] << 8) |
    digest[offset + 3]
  return String(binary % 1_000_000).padStart(6, '0')
}

function base32Decode(value: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = 0
  let buffer = 0
  const bytes: number[] = []
  for (const char of value) {
    const index = alphabet.indexOf(char)
    if (index === -1) continue
    buffer = (buffer << 5) | index
    bits += 5
    if (bits >= 8) {
      bits -= 8
      bytes.push((buffer >> bits) & 0xff)
    }
  }
  return Buffer.from(bytes)
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, Math.max(ms, 0))
  })
}

/** Fills and submits the shared login/re-login form, incl. the OTP-on-403 step. */
export async function fillAndSubmitLogin(page: Page, creds: Credentials): Promise<void> {
  const card = page.locator('.login-card')
  await expect(card).toBeVisible()
  const account = card.locator('input[autocomplete="username"]')
  if ((await account.inputValue()) === '') await account.fill(creds.account)
  await card.locator('input[autocomplete="current-password"]').fill(creds.password)
  await card.getByRole('button', { name: '登录' }).click()

  const otp = card.locator('input[autocomplete="one-time-code"]')
  // A login 403 expands the two-step field (PRD §5.1 两步验证码).
  await expect
    .poll(async () => (await otp.isVisible()) || !(await card.isVisible()), {
      message: 'login neither succeeded nor asked for a two-step code',
      timeout: 30_000,
    })
    .toBe(true)
  if (!(await otp.isVisible())) {
    await expect(card).toHaveCount(0, { timeout: 30_000 })
    return
  }

  // Submit a two-step code. A rejected/replayed code leaves the card up, so
  // retry with the NEXT window's code (up to 3 windows) rather than hammering
  // the same one.
  for (let attempt = 0; attempt < 3; attempt++) {
    const code = creds.otp ?? (await freshTotp())
    await otp.fill(code)
    await card.getByRole('button', { name: '登录' }).click()
    const settled = await card.waitFor({ state: 'hidden', timeout: 20_000 }).then(
      () => true,
      () => false,
    )
    if (settled) return
    if (creds.otp !== undefined) break // an explicit code failed — never replay it
  }
  await expect(card).toHaveCount(0, { timeout: 5_000 })
}

/** Unauthenticated landing → login → authenticated shell (no reload needed). */
export async function loginViaUi(page: Page, creds: Credentials): Promise<void> {
  await page.goto('/')
  await fillAndSubmitLogin(page, creds)
}

/** Waits for the timeline to render either cells or the honest empty state. */
export async function waitForTimeline(page: Page): Promise<void> {
  await expect(page.locator('.grid-area')).toBeVisible()
  await expect
    .poll(async () => page.locator('.grid-cell, .grid-empty').count(), {
      message: 'timeline never rendered a cell or the empty state',
      timeout: 60_000,
    })
    .toBeGreaterThan(0)
}

/**
 * Collects every `/api/*` answer with status ≥ 400 for a later assertion — the
 * suite fails on an unexpected failed request instead of silently passing.
 * `/api/login` is exempt: a 403 there is the expected two-step challenge, and
 * login errors are asserted by the journey itself. A bare `/api/thumb/` 404 is
 * also exempt: not-ready and stale-cacheKey thumbnails are DESIGNED gateway
 * answers (PRD §6.6, VAL-GW-019 — zero NAS calls) with the BrokenIcon UI
 * fallback, and the NAS flips readiness under live libraries. Space-qualified
 * thumb answers are NOT exempt — a cross-space 404 is exactly the audit-issue-3
 * regression this suite exists to catch.
 */
export function trackFailedRequests(page: Page): string[] {
  const failures: string[] = []
  page.on('response', (response) => {
    const url = response.url()
    if (!url.includes('/api/') || url.includes('/api/login')) return
    if (response.status() < 400) return
    if (response.status() === 404 && url.includes('/api/thumb/') && !url.includes('space=')) return
    failures.push(`${response.status()} ${url}`)
  })
  return failures
}

