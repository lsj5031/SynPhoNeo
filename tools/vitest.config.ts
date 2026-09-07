import { defineConfig } from 'vitest/config'

/**
 * Two test projects (scaffold-monorepo contract):
 * - unit: fast, fixture-based, up to 4 forks.
 * - integration: real NAS (loads .env.nas via src/config.ts), single-fork
 *   serialized — NAS-bound specs must never run concurrently.
 */
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['test/unit/**/*.spec.ts'],
          environment: 'node',
          pool: 'forks',
          maxWorkers: 4,
        },
      },
      {
        test: {
          name: 'integration',
          include: ['test/integration/**/*.spec.ts'],
          environment: 'node',
          pool: 'forks',
          fileParallelism: false,
        },
      },
    ],
  },
})
