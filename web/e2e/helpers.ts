import { createHmac } from 'node:crypto'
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
 * Credentials for the campaign. Prefers an explicit `E2E_NAS_OTP`; otherwise
 * generates the current TOTP from `NAS_TOTP_SECRET` (the same secret the perf
 * session helper uses). One login per campaign keeps the NAS account
 * protection from tripping (docs/PERF.md environment notes).
 */
export function credentials(): Credentials | null {
  const account = process.env.E2E_NAS_ACCOUNT?.trim() ?? ''
  const password = process.env.E2E_NAS_PASSWORD ?? ''
  if (account === '' || password === '') return null
  const otp = process.env.E2E_NAS_OTP ?? totp(process.env.NAS_TOTP_SECRET)
  return { account, password, ...(otp === null ? {} : { otp }) }
}

/** An optional second authorized account for the account-switch journey. */
export function secondCredentials(): Credentials | null {
  const account = process.env.E2E_NAS_ACCOUNT_2?.trim() ?? ''
  const password = process.env.E2E_NAS_PASSWORD_2 ?? ''
  if (account === '' || password === '') return null
  const otp = process.env.E2E_NAS_OTP_2 ?? totp(process.env.NAS_TOTP_SECRET_2)
  return { account, password, ...(otp === null ? {} : { otp }) }
}

/** RFC 6238 TOTP (SHA-1, 6 digits, 30 s step). null when no secret is configured. */
export function totp(secret: string | undefined): string | null {
  const trimmed = secret?.replace(/\s+/g, '').toUpperCase()
  if (trimmed === undefined || trimmed === '') return null
  const counter = Math.floor(Date.now() / 1000 / 30)
  const message = Buffer.alloc(8)
  message.writeBigUInt64BE(BigInt(counter))
  const digest = createHmac('sha1', base32Decode(trimmed)).update(message).digest()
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

/** Fills and submits the shared login/re-login form, incl. the OTP-on-403 step. */
export async function fillAndSubmitLogin(page: Page, creds: Credentials): Promise<void> {
  const card = page.locator('.login-card')
  await expect(card).toBeVisible()
  const account = card.locator('input[autocomplete="username"]')
  if ((await account.inputValue()) === '') await account.fill(creds.account)
  await card.locator('input[autocomplete="current-password"]').fill(creds.password)
  await card.getByRole('button', { name: '登录' }).click()

  // A login 403 expands the two-step field (PRD §5.1 两步验证码). Wait for
  // either that field or the card going away (success).
  const otp = card.locator('input[autocomplete="one-time-code"]')
  await expect
    .poll(async () => (await otp.isVisible()) || !(await card.isVisible()), {
      message: 'login neither succeeded nor asked for a two-step code',
      timeout: 30_000,
    })
    .toBe(true)
  if (await otp.isVisible()) {
    if (creds.otp === undefined) {
      throw new Error('the NAS demanded a two-step code — set E2E_NAS_OTP or NAS_TOTP_SECRET')
    }
    await otp.fill(creds.otp)
    await card.getByRole('button', { name: '登录' }).click()
  }
  await expect(card).toHaveCount(0, { timeout: 30_000 })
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
 * Collects every `/api/*` answer with status ≥ 400 for a later assertion —
 * the suite fails on an unexpected failed request instead of silently passing.
 */
export function trackFailedRequests(page: Page): string[] {
  const failures: string[] = []
  page.on('response', (response) => {
    if (response.url().includes('/api/') && response.status() >= 400) {
      failures.push(`${response.status()} ${response.url()}`)
    }
  })
  return failures
}
