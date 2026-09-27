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
    const images = authedPage.locator('.grid-cell img')
    await expect(images.first()).toBeVisible()
    await expect.poll(async () => images.evaluateAll(nodes =>
      nodes.filter(node => node instanceof HTMLImageElement && node.complete && node.naturalWidth > 0).length,
    ), { timeout: 30_000, message: 'no timeline thumbnails decoded' }).toBeGreaterThan(0)
    await expect.poll(async () => images.evaluateAll(nodes =>
      nodes.every(node => node instanceof HTMLImageElement && node.complete),
    ), { timeout: 30_000 }).toBe(true)
    expect(failures, failures.join('\n')).toEqual([])
  })
})
