import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { loadNasConfig, parseEnvFile, redact } from '../../src/config.js'

const exampleFile = fileURLToPath(new URL('../../../.env.nas.example', import.meta.url))

describe('parseEnvFile', () => {
  it('parses KEY=VALUE lines, comments, and quotes', () => {
    const parsed = parseEnvFile(
      [
        '# comment line',
        'NAS_URL=http://192.168.1.10:5000',
        'NAS_PASSWORD="quoted value"',
        "NAS_TOTP_SECRET='single quoted'",
        'NAS_TLS_INSECURE=false',
        '',
        'line without equals',
        '=no-key',
      ].join('\n'),
    )
    expect(parsed.NAS_URL).toBe('http://192.168.1.10:5000')
    expect(parsed.NAS_PASSWORD).toBe('quoted value')
    expect(parsed.NAS_TOTP_SECRET).toBe('single quoted')
    expect(parsed.NAS_TLS_INSECURE).toBe('false')
  })

  it('parses the committed .env.nas.example template', () => {
    const parsed = parseEnvFile(readFileSync(exampleFile, 'utf8'))
    expect(parsed.NAS_URL).toBe('http://192.168.1.10:5000')
    expect(parsed.NAS_TLS_INSECURE).toBe('false')
  })
})

describe('redact', () => {
  it('masks any value for display', () => {
    expect(redact('anything-at-all')).toBe('***')
  })
})

describe('loadNasConfig', () => {
  // Fixture .env files are generated into a temp dir at test time with FAKE
  // placeholder values only — nothing credential-looking is ever committed.
  let fixtureDir: string
  let fixtureFile: string
  let missingKeysFile: string

  beforeAll(() => {
    fixtureDir = mkdtempSync(join(tmpdir(), 'synphoneo-tools-'))
    fixtureFile = join(fixtureDir, 'nas-env.fixture')
    missingKeysFile = join(fixtureDir, 'missing-keys.env')
    writeFileSync(
      fixtureFile,
      [
        '# Fixture — FAKE values generated at test time.',
        'NAS_URL=http://127.0.0.1:5000',
        'NAS_ACCOUNT=fixture_account',
        'NAS_PASSWORD=fake-password-for-tests',
        'NAS_TOTP_SECRET=fake-totp-secret-for-tests',
        'NAS_TLS_INSECURE=false',
        '',
      ].join('\n'),
      'utf8',
    )
    writeFileSync(missingKeysFile, '# only comments — required keys absent\n', 'utf8')
  })

  afterAll(() => {
    rmSync(fixtureDir, { recursive: true, force: true })
  })

  it('loads typed config from the generated fixture', () => {
    const config = loadNasConfig({ envFile: fixtureFile, env: {} })
    expect(config.nasUrl).toBe('http://127.0.0.1:5000')
    expect(config.account).toBe('fixture_account')
    expect(config.tlsInsecure).toBe(false)
  })

  it('lets pre-set env entries win over the file', () => {
    const config = loadNasConfig({ envFile: fixtureFile, env: { NAS_ACCOUNT: 'preset-account' } })
    expect(config.account).toBe('preset-account')
  })

  it('throws naming the missing key, never its value', () => {
    expect(() => loadNasConfig({ envFile: missingKeysFile, env: {} })).toThrowError(
      /Missing required NAS config key: NAS_URL/,
    )
  })
})
