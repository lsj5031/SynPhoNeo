import { describe, expect, it } from 'vitest'

/**
 * Scaffold-level integration placeholder — NOT release-level coverage.
 *
 * Real-surface flows (gateway + NAS) now live in the committed Playwright
 * suite under `web/e2e/` (`pnpm --filter synphoneo-web test:e2e`), which
 * covers the login/session-expiry/logout, filter and shared-space journeys
 * with visible-result and failed-request assertions. This vitest project
 * stays single-fork for any future in-process specs that must never run
 * concurrently.
 */
describe('integration scaffold', () => {
  it('exposes global fetch for gateway API calls', () => {
    expect(typeof fetch).toBe('function')
  })
})
