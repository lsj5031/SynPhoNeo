import { test as base } from '@playwright/test'
import type { BrowserContext, BrowserContextOptions, Page } from '@playwright/test'
import { credentials, loginViaUi, VIEWPORT, WEB_URL, type Credentials } from './helpers'

/**
 * Playwright fixtures for the real-surface E2E suite.
 *
 * `campaign` runs ONCE per worker (workers: 1 → once per run): it logs into the
 * NAS through the real login form and captures the resulting storage state
 * (HttpOnly session cookie + the localStorage session hint). `authedPage` /
 * `authedContext` then reuse that state — ONE DSM login for the whole campaign,
 * exactly as the account-protection discipline requires (docs/PERF.md).
 */

type StorageState = NonNullable<BrowserContextOptions['storageState']>

interface Campaign {
  creds: Credentials | null
  state: StorageState | undefined
}

export const test = base.extend<{ authedContext: BrowserContext; authedPage: Page }, { campaign: Campaign }>({
  campaign: [
    async ({ browser }, use) => {
      const creds = credentials()
      if (creds === null) {
        await use({ creds: null, state: undefined })
        return
      }
      const context = await browser.newContext({ baseURL: WEB_URL, viewport: VIEWPORT })
      const page = await context.newPage()
      await loginViaUi(page, creds)
      const state = await context.storageState()
      await context.close()
      await use({ creds, state })
    },
    { scope: 'worker' },
  ],

  authedContext: async ({ browser, campaign }, use) => {
    const context = await browser.newContext({
      baseURL: WEB_URL,
      viewport: VIEWPORT,
      ...(campaign.state !== undefined ? { storageState: campaign.state } : {}),
    })
    await use(context)
    await context.close()
  },

  authedPage: async ({ authedContext }, use) => {
    await use(await authedContext.newPage())
  },
})

export { expect } from '@playwright/test'
export { credentials, secondCredentials } from './helpers'
