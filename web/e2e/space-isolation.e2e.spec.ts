import type { Page } from '@playwright/test'
import { credentials, expect, test } from './fixtures'
import { trackFailedRequests, waitForTimeline } from './helpers'

/**
 * Clicks SELECTABLE tree rows (the root 照片 span is not selectable) until one
 * renders loaded grid cells. Returns false when the NAS serves no folder items
 * at all (mid-reindex on the synthetic library) — the journey needs a
 * populated folder grid to regress against.
 */
async function openFolderWithCells(page: Page): Promise<boolean> {
  const labels = page.locator('button.folder-tree-label')
  await expect(labels.first()).toBeVisible({ timeout: 30_000 })
  const total = await labels.count()
  for (let attempt = 0; attempt < Math.min(total, 5); attempt++) {
    await labels.nth(attempt).click()
    const populated = await expect
      .poll(async () => page.locator('.grid-cell:not(.is-placeholder)').count(), { timeout: 60_000 })
      .toBeGreaterThan(0)
      .then(
        () => true,
        () => false,
      )
    if (populated) return true
  }
  return false
}

/**
 * Space-isolation and lightbox regressions captured on the real surface
 * (2026-09-12 browser session against the seeded 20k library):
 *
 * 1. Cross-space thumb churn — before the `key={space}` remount, a space
 *    switch kept the folder grid's old-space cells mounted while CellView
 *    rebuilt their URLs with the NEW space's `?space=` qualifier. The
 *    space-scoped side cache correctly 404'd all 41 (no wrong-photo leak, but
 *    a wall of broken cells and noise). The grids must never show one space's
 *    assets under the other space's media URLs.
 * 2. Lightbox surfaces — XL stage, the EXIF line (space-scoped /api/exif),
 *    arrow navigation, Escape.
 * 3. D31 — the album dimension is hidden on this DSM build: once facets
 *    resolve, the 相册 chip must NOT appear.
 */
test.describe('space isolation + lightbox', () => {
  test.skip(credentials() === null, 'set E2E_NAS_ACCOUNT / E2E_NAS_PASSWORD to run the real-surface E2E')

  test('a space switch with a folder open never re-URLs the old space’s thumbs', async ({ authedPage }) => {
    const failures = trackFailedRequests(authedPage)
    await authedPage.goto('/')
    await waitForTimeline(authedPage)

    // Open the folder view and drill into a folder that renders PERSONAL
    // cells (the regression needs a populated folder grid at toggle time).
    await authedPage.locator('.view-switch').getByRole('button', { name: '文件夹' }).click()

    // Tree targets (UX pass 2026-09-12): rows are 28px tall (was 20px, under
    // the 24px minimum), and the root 照片 span no longer fakes a pointer.
    const rootLabel = authedPage.locator('span.folder-tree-label').first()
    await expect(rootLabel).toBeVisible()
    await expect(rootLabel).toHaveCSS('cursor', 'default')
    await expect(authedPage.locator('button.folder-tree-label').first()).toHaveCSS('cursor', 'pointer')
    const rowHeight = await authedPage.locator('.folder-tree-row').first().evaluate((el) => el.getBoundingClientRect().height)
    expect(rowHeight).toBeGreaterThanOrEqual(24)

    const populated = await openFolderWithCells(authedPage)
    test.skip(!populated, 'the NAS serves no folder items right now (synthetic library mid-reindex) — nothing to regress against')

    // Toggle to 共享 and back. With the isolated account both shared pulls
    // land in the honest empty state; either way, NO request may fail.
    const spaceSwitch = authedPage.locator('.space-switch')
    await spaceSwitch.getByRole('button', { name: '共享' }).click()
    await expect(spaceSwitch.getByRole('button', { name: '共享' })).toHaveAttribute('aria-pressed', 'true')
    await waitForTimeline(authedPage)

    await spaceSwitch.getByRole('button', { name: '个人' }).click()
    await expect(spaceSwitch.getByRole('button', { name: '个人' })).toHaveAttribute('aria-pressed', 'true')
    await expect
      .poll(async () => authedPage.locator('.grid-cell').count(), {
        message: 'folder grid never repopulated after switching back',
        timeout: 60_000,
      })
      .toBeGreaterThan(0)

    expect(failures, failures.join('\n')).toEqual([])
  })

  test('the timeline space switch fires no thumb request for the wrong space', async ({ authedPage }) => {
    const failures = trackFailedRequests(authedPage)
    await authedPage.goto('/')
    await waitForTimeline(authedPage)
    await expect
      .poll(async () => authedPage.locator('.grid-cell').count(), { timeout: 60_000 })
      .toBeGreaterThan(0)

    const spaceSwitch = authedPage.locator('.space-switch')
    await spaceSwitch.getByRole('button', { name: '共享' }).click()
    await waitForTimeline(authedPage)
    await spaceSwitch.getByRole('button', { name: '个人' }).click()
    await waitForTimeline(authedPage)
    await expect
      .poll(async () => authedPage.locator('.grid-cell').count(), { timeout: 60_000 })
      .toBeGreaterThan(0)

    expect(failures, failures.join('\n')).toEqual([])
  })

  test('the lightbox opens a photo with its EXIF line and arrow navigation', async ({ authedPage }) => {
    const failures = trackFailedRequests(authedPage)
    await authedPage.goto('/')
    await waitForTimeline(authedPage)
    await expect
      .poll(async () => authedPage.locator('.grid-cell').count(), { timeout: 60_000 })
      .toBeGreaterThan(0)

    // Open a loaded PHOTO cell (placeholder divs and video cells have no
    // stage img) — the lightbox opens with the xl image + EXIF line.
    await authedPage.locator('.grid-cell[data-asset-type="photo"]:not(.is-placeholder)').first().click()
    await expect(authedPage.locator('.lightbox')).toBeVisible()
    const xl = authedPage.locator('.lightbox-img-xl')
    await expect(xl).toBeVisible()
    await expect
      .poll(async () => xl.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0), {
        message: 'the lightbox xl image never decoded',
        timeout: 30_000,
      })
      .toBe(true)

    // The EXIF line resolves through the (space-scoped) /api/exif route.
    await expect(authedPage.locator('.lightbox-exif')).toBeVisible()
    const exif = (await authedPage.locator('.lightbox-exif').innerText()).trim()
    expect(exif).not.toBe('')

    // Position counter (UX pass 2026-09-12): "n / m" sits left of 原图.
    const counter = authedPage.locator('.lightbox-count')
    await expect(counter).toHaveText(/^1 \/ \d+$/)
    const counterBox = await counter.boundingBox()
    const originalBox = await authedPage.locator('.lightbox-original').boundingBox()
    expect(counterBox!.x + counterBox!.width).toBeLessThanOrEqual(originalBox!.x)

    // Arrow navigation settles onto another frame; Escape closes.
    await authedPage.keyboard.press('ArrowRight')
    await expect(authedPage.locator('.lightbox')).toBeVisible()
    await authedPage.keyboard.press('Escape')
    await expect(authedPage.locator('.lightbox')).toHaveCount(0)

    expect(failures, failures.join('\n')).toEqual([])
  })

  test('the album facet chip stays hidden once facets resolve (D31)', async ({ authedPage }) => {
    await authedPage.goto('/')
    await waitForTimeline(authedPage)

    // Facets have resolved when a facet-driven chip appears — the folder facet
    // always has data (root year folders). D31: the album key is never mapped,
    // so its chip must not render (VAL-FLT-002/UI-011).
    const chipBar = authedPage.locator('.chip-bar')
    await expect(chipBar.getByRole('button', { name: '文件夹' })).toBeVisible({ timeout: 30_000 })
    await expect(chipBar.getByRole('button', { name: '相册' })).toHaveCount(0)
  })

  test('the shared-space empty state hides 清空筛选 when no condition is active', async ({ authedPage }) => {
    const failures = trackFailedRequests(authedPage)
    await authedPage.goto('/')
    await waitForTimeline(authedPage)

    const spaceSwitch = authedPage.locator('.space-switch')
    await spaceSwitch.getByRole('button', { name: '共享' }).click()
    await waitForTimeline(authedPage)

    // No condition is active here — the empty copy is "this space has no
    // photos" and the dead 清空筛选 button must be gone (UX pass 2026-09-12).
    // Scoped to the timeline pane: the folder pane's placeholder shares .grid-empty.
    const empty = authedPage.locator('.timeline-pane .grid-empty')
    await expect(empty).toBeVisible()
    await expect(empty).not.toContainText('清空筛选')
    await expect(empty).toContainText('没有照片')

    await spaceSwitch.getByRole('button', { name: '个人' }).click()
    await waitForTimeline(authedPage)
    expect(failures, failures.join('\n')).toEqual([])
  })
})
