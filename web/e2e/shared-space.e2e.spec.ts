import { credentials, expect, test } from './fixtures'
import { trackFailedRequests, waitForTimeline } from './helpers'

/**
 * Shared-space switching on the REAL surface (audit issue 9 "shared media").
 * With an account that has shared content the grid shows it; the isolated test
 * account shows the honest empty state (all FotoTeam calls answer 801). Either
 * way there must be no error and no failed request.
 */
test.describe('shared space', () => {
  test.skip(credentials() === null, 'set E2E_NAS_ACCOUNT / E2E_NAS_PASSWORD to run the real-surface E2E')

  test('switches to 共享 and back without failed requests', async ({ authedPage }) => {
    const failures = trackFailedRequests(authedPage)
    await authedPage.goto('/')
    await waitForTimeline(authedPage)

    const spaceSwitch = authedPage.locator('.space-switch')
    await spaceSwitch.getByRole('button', { name: '共享' }).click()
    await expect(spaceSwitch.getByRole('button', { name: '共享' })).toHaveAttribute('aria-pressed', 'true')
    await waitForTimeline(authedPage)

    await spaceSwitch.getByRole('button', { name: '个人' }).click()
    await expect(spaceSwitch.getByRole('button', { name: '个人' })).toHaveAttribute('aria-pressed', 'true')
    await waitForTimeline(authedPage)

    expect(failures, failures.join('\n')).toEqual([])
  })
})
