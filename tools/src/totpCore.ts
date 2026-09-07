/**
 * Pure TOTP helpers (otpauth) — no I/O, no side effects.
 *
 * The NAS clock runs ~30–60 s ahead of this Mac (live-verified), so logins
 * try the TOTP windows in the order +1 (next), 0 (current), +2 — baked in
 * as TOTP_WINDOW_ORDER. Shared by the TOTP CLI and nasClient.
 */

import { TOTP } from 'otpauth'

/** Window offsets (×30 s) tried at login, in exactly this order. */
export const TOTP_WINDOW_ORDER: readonly number[] = [1, 0, 2]

export interface WindowCode {
  /** 30 s tick offset relative to the local clock. */
  offset: number
  label: string
  code: string
}

function codeAtOffset(base32Secret: string, offset: number, epochSeconds: number): string {
  const totp = new TOTP({ secret: base32Secret, digits: 6, period: 30, algorithm: 'SHA1' })
  return totp.generate({ timestamp: (epochSeconds + offset * 30) * 1000 })
}

/** Candidate codes for `epochSeconds` (default: now), +1 window first. */
export function windowCodes(base32Secret: string, epochSeconds: number = Math.floor(Date.now() / 1000)): WindowCode[] {
  return TOTP_WINDOW_ORDER.map((offset) => ({
    offset,
    label: offset === 0 ? ' 0' : `${offset > 0 ? '+' : ''}${offset}`,
    code: codeAtOffset(base32Secret, offset, epochSeconds),
  }))
}

/** Single code at a window offset (login loop uses this per attempt). */
export function totpCodeAt(base32Secret: string, offset: number, epochSeconds: number = Math.floor(Date.now() / 1000)): string {
  return codeAtOffset(base32Secret, offset, epochSeconds)
}
