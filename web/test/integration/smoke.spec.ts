import { describe, expect, it } from 'vitest'

/**
 * Scaffold-level integration placeholder. Web-side real-surface flows
 * (gateway + NAS) are exercised through agent-browser E2E per the mission
 * testing strategy; this project stays single-fork for any future specs that
 * must never run concurrently.
 */
describe('integration scaffold', () => {
  it('exposes global fetch for gateway API calls', () => {
    expect(typeof fetch).toBe('function')
  })
})
