import { credentials, expect, test } from './fixtures'
import { trackFailedRequests, waitForTimeline } from './helpers'

/**
 * Filter apply / clear on the REAL surface (audit issue 9), including the
 * audit-issue-4 regression: a check made inside the 300 ms debounce must
 * survive an ordinary dismissal instead of being silently dropped.
 */
test.describe('filter apply / clear', () => {
  test.skip(credentials() === null, 'set E2E_NAS_ACCOUNT / E2E_NAS_PASSWORD to run the real-surface E2E')

  test('a camera check survives dismissal, refilters the grid, and 清空 restores it', async ({ authedPage }) => {
    const failures = trackFailedRequests(authedPage)
    await authedPage.goto('/')
    await waitForTimeline(authedPage)

    const chipBar = authedPage.locator('.chip-bar')
    await chipBar.getByRole('button', { name: '相机' }).click()

    const search = authedPage.locator('.filter-popover-search')
    await expect(search).toBeVisible()
    const firstRow = authedPage.locator('.filter-popover [role="option"]').first()
    await expect(firstRow).toBeVisible({ timeout: 15_000 })
    const name = (await firstRow.locator('.filter-row-name').innerText()).trim()
    expect(name).not.toBe('')
    // Exercise the live search box with a real substring of a real camera name.
    await search.fill(name.slice(0, Math.min(4, name.length)))
    await expect(authedPage.locator('.filter-popover [role="option"]').first()).toBeVisible()

    await authedPage.locator('.filter-popover [role="option"]').first().click()

    // Dismiss INSIDE the 300 ms debounce (audit issue 4): the check must stick.
    await authedPage.keyboard.press('Escape')
    await expect(authedPage.locator('.filter-popover')).toHaveCount(0)

    const chip = chipBar.getByRole('button', { name: `${name} ×` }).first()
    await expect(chip).toBeVisible({ timeout: 10_000 })
    await expect(chipBar.getByRole('button', { name: '清空' })).toBeVisible()
    // The trigger now carries its count badge → the condition is committed.
    await expect(chipBar.getByRole('button', { name: /^相机 \d+$/ })).toBeVisible()

    // The grid refilters under the committed condition.
    await expect.poll(async () => authedPage.locator('.grid-cell').count(), { timeout: 60_000 }).toBeGreaterThan(0)
    expect(failures, failures.join('\n')).toEqual([])

    // 清空 drops every condition and restores the full library.
    await chipBar.getByRole('button', { name: '清空' }).click()
    await expect(chipBar.getByRole('button', { name: '清空' })).toHaveCount(0)
    await expect(chipBar.getByRole('button', { name: '相机' })).toBeVisible()
    await waitForTimeline(authedPage)
    expect(failures, failures.join('\n')).toEqual([])
  })
})
