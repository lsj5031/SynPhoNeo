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
    expect(config.facetTtl).toBe(600)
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
      FACET_TTL: '60',
      LOG_LEVEL: 'debug',
      NAS_TLS_INSECURE: 'true',
      NAS_CA_FILE: '/path/to/ca.pem',
      SESSION_SECRET: 'test-only-placeholder',
    })
    expect(config.port).toBe(3200)
    expect(config.thumbConcurrency).toBe(3)
    expect(config.listConcurrency).toBe(1)
    expect(config.facetTtl).toBe(60)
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

  it('requires SESSION_SECRET in production', () => {
    expect(() => loadConfig({ ...baseEnv, NODE_ENV: 'production' })).toThrowError(/SESSION_SECRET/)
    expect(() =>
      loadConfig({ ...baseEnv, NODE_ENV: 'production', SESSION_SECRET: 'test-only-placeholder' }),
    ).not.toThrow()
  })
})
