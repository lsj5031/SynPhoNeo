import { describe, expect, it } from 'vitest'

/**
 * Scaffold-level integration check: the integration project resolves the real
 * NAS environment via setup.ts (.env.nas → process.env). Real-NAS endpoint
 * specs are added by the gateway features (M0/M1). Values are asserted,
 * never printed.
 */
describe('integration environment', () => {
  it('resolves NAS_URL from .env.nas without exposing secrets', () => {
    expect(process.env.NAS_URL).toMatch(/^https?:\/\//)
  })
})
