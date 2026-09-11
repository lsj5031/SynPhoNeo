import { credentials, expect, test } from './fixtures'
import { trackFailedRequests, waitForTimeline } from './helpers'

/**
 * Authenticated boot against the real backend (audit issue 9). The previous
 * `test/integration/smoke.spec.ts` only asserted that `fetch` exists; this
 * drives the actual surface and fails on any unexpected 4xx/5xx API answer.
 */
test.describe('authenticated boot', () => {
  test.skip(credentials() === null, 'set E2E_NAS_ACCOUNT / E2E_NAS_PASSWORD to run the real-surface E2E')

  test('loads the timeline with zero failed API requests', async ({ authedPage }) => {
    const failures = trackFailedRequests(authedPage)
    await authedPage.goto('/')
    await expect(authedPage.locator('.topbar')).toBeVisible()
    await waitForTimeline(authedPage)
    expect(failures, failures.join('\n')).toEqual([])
  })
})
