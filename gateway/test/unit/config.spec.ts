import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadConfig } from '../../src/config.js'

const baseEnv = { NAS_URL: 'https://192.168.1.10:5001' }

describe('loadConfig', () => {
  it('applies PRD §8.5 defaults', () => {
    const config = loadConfig(baseEnv)
    expect(config.nasUrl).toBe('https://192.168.1.10:5001')
    expect(config.port).toBe(3100)
    expect(config.thumbConcurrency).toBe(8)
    expect(config.listConcurrency).toBe(2)
    expect(config.thumbCacheMb).toBe(64)
    expect(config.facetTtl).toBe(600)
    expect(config.bucketTtl).toBe(30)
    expect(config.sessionTtl).toBe(86_400)
    expect(config.sessionMax).toBe(1000)
    expect(config.logLevel).toBe('info')
    expect(config.nasTlsInsecure).toBe(false)
    expect(config.nasCaFile).toBeUndefined()
    expect(config.sessionSecret).toBeUndefined()
  })

  it('parses overrides from the environment', () => {
    const config = loadConfig({
      ...baseEnv,
      PORT: '3200',
      THUMB_CONCURRENCY: '3',
      LIST_CONCURRENCY: '1',
      THUMB_CACHE_MB: '0',
      FACET_TTL: '60',
      BUCKET_TTL: '10',
      SESSION_TTL: '3600',
      SESSION_MAX: '50',
      LOG_LEVEL: 'debug',
      NAS_TLS_INSECURE: 'true',
      NAS_CA_FILE: '/path/to/ca.pem',
      SESSION_SECRET: 'test-only-placeholder',
    })
    expect(config.port).toBe(3200)
    expect(config.thumbConcurrency).toBe(3)
    expect(config.listConcurrency).toBe(1)
    expect(config.thumbCacheMb).toBe(0) // D33: 0 disables the cache — meaningful, not malformed
    expect(config.facetTtl).toBe(60)
    expect(config.bucketTtl).toBe(10)
    expect(config.sessionTtl).toBe(3600)
    expect(config.sessionMax).toBe(50)
    expect(config.logLevel).toBe('debug')
    expect(config.nasTlsInsecure).toBe(true)
    expect(config.nasCaFile).toBe('/path/to/ca.pem')
    expect(config.sessionSecret).toBe('test-only-placeholder')
  })

  it('falls back to defaults on malformed values', () => {
    const config = loadConfig({ ...baseEnv, PORT: 'not-a-port', THUMB_CONCURRENCY: 'x' })
    expect(config.port).toBe(3100)
    expect(config.thumbConcurrency).toBe(8)
  })

  it('throws when NAS_URL is missing', () => {
    expect(() => loadConfig({})).toThrowError(/NAS_URL/)
  })

  it('creates and reuses a dev secret file via SESSION_SECRET_FILE (VAL-CROSS-002 restart stability)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spn-secret-'))
    const file = join(dir, 'nested', 'session-secret')

    // First load: the file does not exist → a secret is generated and persisted.
    const first = loadConfig({ ...baseEnv, SESSION_SECRET_FILE: file })
    expect(first.sessionSecret).toBeTruthy()
    expect(readFileSync(file, 'utf8')).toBe(first.sessionSecret)

    // Second load (the restart): the SAME secret comes back from the file —
    // signed remember-device cookies stay verifiable across processes.
    const second = loadConfig({ ...baseEnv, SESSION_SECRET_FILE: file })
    expect(second.sessionSecret).toBe(first.sessionSecret)

    // A pre-existing file's content is trusted verbatim.
    writeFileSync(file, 'preexisting-secret-placeholder')
    const third = loadConfig({ ...baseEnv, SESSION_SECRET_FILE: file })
    expect(third.sessionSecret).toBe('preexisting-secret-placeholder')
  })

  it('SESSION_SECRET env wins over SESSION_SECRET_FILE', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spn-secret-'))
    const file = join(dir, 'secret')
    writeFileSync(file, 'file-secret-placeholder')
    const config = loadConfig({
      ...baseEnv,
      SESSION_SECRET: 'env-secret-placeholder',
      SESSION_SECRET_FILE: file,
    })
    expect(config.sessionSecret).toBe('env-secret-placeholder')
  })

  it('requires SESSION_SECRET in production', () => {
    expect(() => loadConfig({ ...baseEnv, NODE_ENV: 'production' })).toThrowError(/SESSION_SECRET/)
    expect(() =>
      loadConfig({ ...baseEnv, NODE_ENV: 'production', SESSION_SECRET: 'test-only-placeholder' }),
    ).not.toThrow()
  })
})
