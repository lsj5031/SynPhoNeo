import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { TOTP_WINDOW_ORDER, totpCodeAt, windowCodes } from '../../src/totpCore.js'

// FAKE secret generated AT RUNTIME — no credential-shaped literals in code.
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const fakeSecret = (): string =>
  Array.from(randomBytes(20))
    .map((b) => B32[b % 32]!)
    .join('')

describe('TOTP window order', () => {
  it('tries +1 first, then 0, then +2 (NAS clock ahead quirk)', () => {
    expect(TOTP_WINDOW_ORDER).toEqual([1, 0, 2])
    expect(windowCodes(fakeSecret()).map((w) => w.offset)).toEqual([1, 0, 2])
  })

  it('produces 6-digit codes that differ across windows', () => {
    const codes = windowCodes(fakeSecret(), 1_800_000_000)
    for (const { code } of codes) {
      expect(code).toMatch(/^\d{6}$/)
    }
    expect(new Set(codes.map((c) => c.code)).size).toBe(3)
  })

  it('is deterministic for a given secret and epoch', () => {
    const secret = fakeSecret()
    const a = windowCodes(secret, 1_800_000_000)
    const b = windowCodes(secret, 1_800_000_000)
    expect(a).toEqual(b)
  })

  it('shifts the code when the window offset changes', () => {
    const secret = fakeSecret()
    expect(totpCodeAt(secret, 0, 1_800_000_000)).not.toBe(totpCodeAt(secret, 1, 1_800_000_000))
  })
})
