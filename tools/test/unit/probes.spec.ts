import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { redactSecrets, sanitizeJson } from '../../src/probes/sanitize.js'
import { median } from '../../src/probes/types.js'
import { encodeParam } from '../../src/nasClient.js'

const fakeSecret = (n = 24): string => randomBytes(n).toString('hex')

describe('redactSecrets', () => {
  it('replaces every occurrence of every secret', () => {
    const sid = fakeSecret(16)
    const pw = fakeSecret(12)
    const text = `{"sid":"${sid}","url":"x?_sid=${sid}&y=1","pw":"${pw}","keep":"ok"}`
    const out = redactSecrets(text, [sid, pw])
    expect(out).not.toContain(sid)
    expect(out).not.toContain(pw)
    expect(out).toContain('"keep":"ok"')
    expect(out.match(/<redacted>/g)?.length).toBeGreaterThanOrEqual(3)
  })

  it('strips credential-shaped query params even when the value is unknown', () => {
    const out = redactSecrets('https://nas/webapi/entry.cgi?api=SYNO.Foto.Thumbnail&_sid=abcdef123456&size=sm', [])
    expect(out).not.toContain('abcdef123456')
    expect(out).toContain('size=sm')
    expect(out).toContain('_sid=<redacted>')
  })

  it('ignores short secrets (below 4 chars) to avoid mangling data', () => {
    expect(redactSecrets('abc', ['a'])).toBe('abc')
  })
})

describe('sanitizeJson', () => {
  it('scrubs secrets nested in structures and stays valid JSON', () => {
    const did = fakeSecret(20)
    const value = { data: { items: [{ id: 1, note: `did=${did}` }], token: did }, success: true }
    const out = sanitizeJson(value, [did]) as typeof value
    expect(JSON.stringify(out)).not.toContain(did)
    expect(out.success).toBe(true)
    expect(out.data.items[0]!.id).toBe(1)
  })

  it('handles undefined (error envelopes have no data) instead of crashing', () => {
    // Regression: JSON.stringify(undefined) returns undefined, which crashed
    // redactSecrets on the 119 error path (probe run 2026-09-07T21:24Z).
    expect(sanitizeJson(undefined, [])).toBeNull()
    // JSON.stringify drops undefined-valued keys — the data key just vanishes.
    expect(sanitizeJson({ success: false, data: undefined }, [])).toEqual({ success: false })
  })
})

describe('median', () => {
  it('returns the middle value for odd samples', () => {
    expect(median([3, 1, 2])).toBe(2)
  })
  it('averages the middle pair for even samples', () => {
    expect(median([4, 1, 3, 2])).toBe(3) // rounded mean of 2 and 4? (2+4)/2=3
  })
  it('is NaN for an empty sample', () => {
    expect(median([])).toBeNaN()
  })
})

describe('encodeParam (DSM parameter encoding)', () => {
  it('sends scalars plain', () => {
    expect(encodeParam('takentime')).toBe('takentime')
    expect(encodeParam(0)).toBe('0')
    expect(encodeParam(true)).toBe('true')
  })
  it('JSON-encodes arrays and objects (rating=[1,2], time=[{...}])', () => {
    expect(encodeParam([1, 2])).toBe('[1,2]')
    expect(encodeParam([{ start_time: 1, end_time: 2 }])).toBe('[{"start_time":1,"end_time":2}]')
  })
})
