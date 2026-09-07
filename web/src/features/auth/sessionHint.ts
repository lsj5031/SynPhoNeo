/**
 * Non-credential session hint (localStorage, web-login). The gateway session
 * lives in an HttpOnly cookie the app cannot read, and there is no whoami
 * endpoint — so the boot decision (main view vs login page) uses this flag.
 * It is NOT a credential (no sid/did/password ever lands here — VAL-AUTH-017):
 * it only says "a gateway session existed last time". A dead session surfaces
 * on the next API call, whose 401 tears the session down via the unauthorized
 * hook.
 */
const SESSION_HINT_KEY = 'synphoneo.session'

export function readSessionHint(): boolean {
  try {
    return localStorage.getItem(SESSION_HINT_KEY) === '1'
  } catch {
    return false
  }
}

export function writeSessionHint(): void {
  try {
    localStorage.setItem(SESSION_HINT_KEY, '1')
  } catch {
    // Storage unavailable — the in-memory state still works this session.
  }
}

export function clearSessionHint(): void {
  try {
    localStorage.removeItem(SESSION_HINT_KEY)
  } catch {
    // Ignore — nothing to clean up.
  }
}
