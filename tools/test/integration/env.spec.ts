import { describe, expect, it } from 'vitest'
import { loadNasConfig, redact } from '../../src/config.js'

/**
 * Scaffold-level integration check: the real .env.nas is present and loads.
 * Probe-kit, fixture and upload specs (real NAS) are added by the
 * nas-tools-worker features. Values are asserted, never printed.
 */
describe('NAS environment (.env.nas)', () => {
  it('loads all required keys without exposing them', () => {
    const config = loadNasConfig()
    expect(config.nasUrl).toMatch(/^https?:\/\//)
    expect(config.account.length).toBeGreaterThan(0)
    expect(config.password.length).toBeGreaterThan(0)
    expect(config.totpSecret.length).toBeGreaterThan(0)
    expect(redact(config.password)).toBe('***')
  })
})
