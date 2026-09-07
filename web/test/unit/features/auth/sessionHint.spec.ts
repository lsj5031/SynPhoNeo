import { beforeEach, describe, expect, it } from 'vitest'
import { clearSessionHint, readSessionHint, writeSessionHint } from '../../../../src/features/auth/sessionHint'

/**
 * Non-credential session hint (web-login). The gateway session lives in an
 * HttpOnly cookie the app cannot read and there is no whoami endpoint, so the
 * boot decision (main view vs login page) uses this flag. It must never hold
 * a credential (VAL-AUTH-017) — only the literal '1'.
 */
describe('session hint', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('reads false when absent', () => {
    expect(readSessionHint()).toBe(false)
  })

  it('write → read true; clear → false', () => {
    writeSessionHint()
    expect(readSessionHint()).toBe(true)
    expect(localStorage.getItem('synphoneo.session')).toBe('1')
    clearSessionHint()
    expect(readSessionHint()).toBe(false)
    expect(localStorage.getItem('synphoneo.session')).toBeNull()
  })
})
