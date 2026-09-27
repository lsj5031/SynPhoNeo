import { defineConfig } from 'vitest/config'

/**
 * Test projects:
 * - unit: fast, fixture-based, up to 4 forks; no browser or NAS required.
 * - perf-browser: local Chrome fixtures, explicit opt-in; no NAS or credentials.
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
          name: 'perf-browser',
          include: ['test/perf-browser/**/*.spec.ts'],
          environment: 'node',
          pool: 'forks',
          fileParallelism: false,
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
