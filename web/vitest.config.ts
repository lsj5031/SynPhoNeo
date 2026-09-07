import { defineConfig } from 'vitest/config'

/**
 * Two test projects (scaffold-monorepo contract):
 * - unit: fast component/pure-logic tests (jsdom), up to 4 forks.
 * - integration: serialized single-fork project for specs that must never run
 *   concurrently; browser-surface flows are covered by agent-browser E2E.
 */
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['test/unit/**/*.spec.{ts,tsx}'],
          environment: 'jsdom',
          pool: 'forks',
          maxWorkers: 4,
        },
      },
      {
        test: {
          name: 'integration',
          include: ['test/integration/**/*.spec.{ts,tsx}'],
          environment: 'node',
          pool: 'forks',
          fileParallelism: false,
        },
      },
    ],
  },
})
