import { defineConfig } from '@playwright/test'
import { VIEWPORT, WEB_URL } from './e2e/helpers'

/**
 * Real-surface E2E (audit issue 9 "repeatable browser coverage"). Drives the
 * running dev stack — gateway on :3100 behind the vite dev server on :3101, or
 * the built single-port server — and asserts against visible results and
 * failed requests instead of the old placeholder.
 *
 * Prerequisites (see docs/OPERATIONS.md "End-to-end (browser) tests"):
 *   set -a; . ./.env.nas; set +a
 *   E2E_NAS_ACCOUNT="$NAS_ACCOUNT" E2E_NAS_PASSWORD="$NAS_PASSWORD" \
 *     pnpm --filter synphoneo-web test:e2e
 *
 * Without credentials every spec SKIPS, so this never runs in a credential-less
 * CI. Uses the system Google Chrome (override with E2E_CHROME_PATH) — no
 * Playwright browser download.
 */
export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.e2e.spec.ts',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  // ONE DSM session per campaign: never log in concurrently (account protection).
  workers: 1,
  retries: 0,
  reporter: [['list']],
  outputDir: 'test-results',
  use: {
    baseURL: WEB_URL,
    viewport: VIEWPORT,
    ...(process.env.E2E_CHROME_PATH !== undefined
      ? { launchOptions: { executablePath: process.env.E2E_CHROME_PATH } }
      : { channel: 'chrome' as const }),
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
})
