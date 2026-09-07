import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { loadNasConfig } from '../../src/config.js'
import { NasClient } from '../../src/nasClient.js'

/**
 * Real-NAS integration: the TOTP/device-token login recipe (architecture §4).
 * Single login per run — never brute-force (DSM auto-block risk). Asserts
 * behavior, never prints secrets.
 *
 * The did state file is redirected to a temp dir so tests never touch the
 * operator's saved device token.
 */
describe('NAS login (real NAS)', () => {
  let stateDir: string
  let didStateFile: string

  beforeAll(() => {
    stateDir = mkdtempSync(join(tmpdir(), 'synphoneo-login-'))
    didStateFile = join(stateDir, 'nas-did.json')
  })

  afterAll(() => {
    rmSync(stateDir, { recursive: true, force: true })
  })

  it('logs in (device token or TOTP windows +1/0/+2), reads, logs out', async () => {
    const config = loadNasConfig()
    const client = new NasClient(config, { didStateFile })

    const { usedDeviceToken } = await client.login()
    expect(usedDeviceToken).toBeTypeOf('boolean')

    // Authenticated read must succeed with the fresh session.
    const info = await client.apiInfo('SYNO.API.Auth')
    expect(info).toBeTruthy()

    await client.logout()
  }, 120_000)

  it('skips OTP on the second login via the saved device token', async () => {
    const config = loadNasConfig()
    const first = new NasClient(config, { didStateFile })
    await first.login()
    await first.logout()

    // The first login persisted a did — a fresh client must now log in via
    // device token (usedDeviceToken === true), i.e. zero OTP attempts.
    const second = new NasClient(config, { didStateFile })
    const { usedDeviceToken } = await second.login()
    expect(usedDeviceToken).toBe(true)
    await second.logout()
  }, 120_000)
})
