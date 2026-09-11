import { credentials, expect, secondCredentials, test } from './fixtures'
import { fillAndSubmitLogin, loginViaUi, VIEWPORT, WEB_URL, waitForTimeline } from './helpers'

/**
 * Session lifecycle on the REAL surface (audit issue 9): a mid-session 401
 * opens the INLINE re-login dialog over the intact view, and 退出 returns to
 * the login page. Account switching runs when E2E_NAS_ACCOUNT_2 is provided.
 */
test.describe('session lifecycle', () => {
  test.skip(credentials() === null, 'set E2E_NAS_ACCOUNT / E2E_NAS_PASSWORD to run the real-surface E2E')

  test('a mid-session 401 opens the inline re-login dialog, recovers, then logout returns to login', async ({
    authedPage,
    authedContext,
  }) => {
    const creds = credentials()
    if (creds === null) return

    await authedPage.goto('/')
    await expect(authedPage.locator('.topbar')).toBeVisible({ timeout: 15_000 })
    await waitForTimeline(authedPage)

    // Drop ONLY this context's gateway cookie — the campaign session backing
    // the other tests stays valid. A reload then boots from the local session
    // hint and the first 401 opens the inline dialog (no redirect, no teardown).
    await authedContext.clearCookies({ name: 'spn_session' })
    await authedPage.reload()
    await expect(authedPage.locator('.relogin-card')).toBeVisible({ timeout: 30_000 })
    await expect(authedPage.locator('.grid-area')).toBeVisible()

    await fillAndSubmitLogin(authedPage, creds)
    await expect(authedPage.locator('.relogin-card')).toHaveCount(0, { timeout: 30_000 })
    await waitForTimeline(authedPage)

    // 退出 tears the renewed session down and returns to the login page.
    await authedPage.locator('.account-button').click()
    await authedPage.getByRole('button', { name: '退出' }).click()
    await expect(authedPage.locator('.login-card')).toBeVisible({ timeout: 15_000 })
    await expect(authedPage.locator('.topbar')).toHaveCount(0)
  })

  test('switching accounts shows the second account and its own library', async ({ browser }) => {
    const second = secondCredentials()
    test.skip(second === null, 'set E2E_NAS_ACCOUNT_2 / E2E_NAS_PASSWORD_2 to exercise account switching')
    if (second === null) return

    const context = await browser.newContext({ baseURL: WEB_URL, viewport: VIEWPORT })
    const page = await context.newPage()
    try {
      await loginViaUi(page, second)
      await expect(page.locator('.account-button')).toHaveText(second.account)
      await waitForTimeline(page)
    } finally {
      await context.close()
    }
  })
})
