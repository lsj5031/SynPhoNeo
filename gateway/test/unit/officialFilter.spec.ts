import { describe, expect, it } from 'vitest'
import { encodeParamValue } from '../../src/dsm/client.js'
import { GatewayError } from '../../src/errors.js'
import {
  endOfDay,
  isKeywordMode,
  keywordSearchParams,
  normalizeFilter,
  normalizeItemsBody,
  officialFilterParams,
} from '../../src/officialFilter.js'

function expect400(fn: () => unknown): void {
  try {
    fn()
    expect.fail('expected GatewayError 400')
  } catch (err) {
    expect(err).toBeInstanceOf(GatewayError)
    expect((err as GatewayError).status).toBe(400)
  }
}

describe('normalizeFilter — defaults + validation (VAL-GW-009: no NAS call on 400)', () => {
  it('absent body → whole-library personal filter (arrays default [])', () => {
    expect(normalizeFilter(undefined)).toEqual({
      space: 'personal',
      albumIds: [],
      personIds: [],
      cameraIds: [],
      lensIds: [],
      tagIds: [],
      ratings: [],
    })
  })

  it('absent space defaults to personal (VAL-GW-027)', () => {
    expect(normalizeFilter({}).space).toBe('personal')
    expect(normalizeFilter({ space: 'shared' }).space).toBe('shared')
  })

  it('trims q; blank q drops out (not keyword mode)', () => {
    expect(normalizeFilter({ q: '  synphoneo  ' }).q).toBe('synphoneo')
    expect(normalizeFilter({ q: '   ' }).q).toBeUndefined()
  })

  it.each([
    ['bad space', { space: 'team' }],
    ['from as string', { from: '2023' }],
    ['negative to', { to: -1 }],
    ['folderId as string', { folderId: '5' }],
    ['includeSub as number', { includeSub: 1 }],
    ['bad itemType', { itemType: 'live' }],
    ['q as number', { q: 5 }],
    ['albumIds scalar', { albumIds: 3 }],
    ['cameraIds with junk', { cameraIds: [1, 'x'] }],
    ['ratings with float', { ratings: [1.5] }],
  ])('%s → 400 GatewayError', (_name, body) => {
    expect400(() => normalizeFilter(body))
  })

  // misc-gateway-nits #3: a non-object Filter body (array/string/number/null)
  // must NEVER silently normalize to an empty Filter and hit the NAS — 400.
  it.each([
    ['array body', []],
    ['string body', 'personal'],
    ['number body', 42],
    ['null body', null],
  ])('%s → 400 (never a silent empty Filter, misc-gateway-nits #3)', (_name, body) => {
    expect400(() => normalizeFilter(body as never))
  })
})

describe('normalizeItemsBody — offset/limit validation', () => {
  it('defaults: offset 0, limit 200 (PRD page of 200)', () => {
    const { filter, offset, limit } = normalizeItemsBody({ space: 'personal' })
    expect(offset).toBe(0)
    expect(limit).toBe(200)
    expect(filter.space).toBe('personal')
  })

  it.each([
    ['negative offset', { offset: -1 }],
    ['float offset', { offset: 1.5 }],
    ['limit 0', { limit: 0 }],
    ['limit over cap', { limit: 501 }],
    ['limit as string', { limit: '200' }],
  ])('%s → 400', (_name, body) => {
    expect400(() => normalizeItemsBody(body))
  })

  it('accepts the contract page shape {space, offset, limit}', () => {
    const parsed = normalizeItemsBody({ space: 'personal', offset: 200, limit: 200 })
    expect(parsed.offset).toBe(200)
    expect(parsed.limit).toBe(200)
  })

  it('array items body → 400 (never an empty filter, misc-gateway-nits #3)', () => {
    expect400(() => normalizeItemsBody([] as never))
  })
})

describe('officialFilterParams — official names + D23 end-of-day (VAL-FLT-026)', () => {
  it('encodes every supported dimension with its official param name (API_MAP §5)', () => {
    const filter = normalizeFilter({
      space: 'personal',
      from: 1785542400,
      to: 1788220800,
      folderId: 10317,
      personIds: [1],
      cameraIds: [182],
      lensIds: [2],
      tagIds: [3],
      ratings: [0, 4],
      itemType: 'video',
    })
    expect(officialFilterParams(filter)).toEqual({
      time: [{ start_time: 1785542400, end_time: 1788307199 }],
      folder_filter: [10317],
      person: [1],
      camera: [182],
      lens: [2],
      general_tag: [3],
      rating: [0, 4],
      item_type: [1],
    })
  })

  it('D31: non-empty albumIds → 400 (album filter unsupported on this build); empty albumIds pass', () => {
    expect400(() => normalizeFilter({ albumIds: [9] }))
    // The UI always sends the field as []; that must stay accepted.
    expect(normalizeFilter({ albumIds: [] }).albumIds).toEqual([])
  })

  it('normalizes ANY `to` second to its day end 23:59:59 (D23 day-inclusive)', () => {
    // 1788220800 = 2026-06-01T00:00:00Z → end_time must become 1788307199
    // (June-1 23:59:59), never bleeding scope semantics to the caller.
    expect(endOfDay(1788220800)).toBe(1788307199)
    // Identity when already end-of-day:
    expect(endOfDay(1788307199)).toBe(1788307199)
    const filter = normalizeFilter({ to: 1788220800 })
    expect(officialFilterParams(filter).time).toEqual([{ end_time: 1788307199 }])
  })

  it('from-only sends start_time; to-only sends end_time', () => {
    expect(officialFilterParams(normalizeFilter({ from: 100 }))).toEqual({
      time: [{ start_time: 100 }],
    })
    expect(officialFilterParams(normalizeFilter({ to: 86399 }))).toEqual({
      time: [{ end_time: 86399 }],
    })
  })

  it('no conditions → no filter params (buckets then use Timeline get)', () => {
    expect(officialFilterParams(normalizeFilter({}))).toEqual({})
  })

  it('arrays encode as JSON literals over the wire (§4.8, VAL-FLT-026)', () => {
    const filter = normalizeFilter({ cameraIds: [182, 183], ratings: [0] })
    const params = officialFilterParams(filter)
    expect(encodeParamValue(params.camera)).toBe('[182,183]')
    expect(encodeParamValue(params.rating)).toBe('[0]')
    expect(encodeParamValue('takentime')).toBe('takentime')
    expect(JSON.parse(encodeParamValue(officialFilterParams(normalizeFilter({ to: 100 })).time))).toEqual([
      { end_time: 86399 },
    ])
  })
})

describe('keyword mode (D3) — q wins exclusively', () => {
  it('isKeywordMode only when q is non-empty', () => {
    expect(isKeywordMode(normalizeFilter({ q: 'synphoneo' }))).toBe(true)
    expect(isKeywordMode(normalizeFilter({}))).toBe(false)
    expect(isKeywordMode(normalizeFilter({ q: ' ' }))).toBe(false)
  })

  it('keyword params carry ONLY the keyword — every other condition is dropped', () => {
    const filter = normalizeFilter({
      q: 'synphoneo',
      cameraIds: [182],
      ratings: [5],
      from: 100,
      to: 200,
      itemType: 'video',
    })
    expect(keywordSearchParams(filter)).toEqual({ keyword: 'synphoneo' })
    expect(Object.keys(keywordSearchParams(filter))).toEqual(['keyword'])
  })
})
