import { defineConfig } from 'vitest/config'

// Browser integration coverage lives in web/e2e (Playwright).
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
    ],
  },
})
