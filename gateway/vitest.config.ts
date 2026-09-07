import { defineConfig } from 'vitest/config'

/**
 * Two test projects (scaffold-monorepo contract):
 * - unit: fast, fixture-based, up to 4 forks (10-core machine).
 * - integration: real NAS, single-fork serialized — NAS-bound specs must never
 *   run concurrently (NAS discipline: ≤2 list-class calls, ≤8 thumbnails).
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
          setupFiles: ['test/integration/setup.ts'],
          pool: 'forks',
          fileParallelism: false,
        },
      },
    ],
  },
})
