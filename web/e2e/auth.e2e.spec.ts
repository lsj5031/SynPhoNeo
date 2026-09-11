import { credentials, expect, test } from './fixtures'
import { loginViaUi, trackFailedRequests, waitForTimeline } from './helpers'

/**
 * Login journey on the REAL surface (audit issue 9: login covered by a
 * committed browser command). Runs from a clean, unauthenticated context.
 */
test.describe('login journey', () => {
  test.skip(credentials() === null, 'set E2E_NAS_ACCOUNT / E2E_NAS_PASSWORD to run the real-surface E2E')

  test('an unauthenticated boot shows ONLY the login page, not the shell (VAL-AUTH-001)', async ({ page }) => {
    await page.goto('/')
    await expect(page.locator('.login-card')).toBeVisible()
    await expect(page.locator('.topbar')).toHaveCount(0)
    await expect(page.locator('.grid-area')).toHaveCount(0)
  })

  test('a real login renders the authenticated shell and loads the timeline', async ({ page }) => {
    const creds = credentials()
    if (creds === null) return
    const failures = trackFailedRequests(page)
    await loginViaUi(page, creds)
    await expect(page.locator('.topbar')).toBeVisible()
    await waitForTimeline(page)
    // No failed API answer on the happy path (a login 403/OTP is handled above).
    expect(failures, failures.join('\n')).toEqual([])
  })
})
