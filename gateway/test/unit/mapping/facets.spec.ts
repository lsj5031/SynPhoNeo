import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { emptyFacets, mapFacets } from '../../../src/mapping/facets.js'

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(`test/fixtures/${name}`, 'utf8')) as unknown

const facetsFixture = fixture('search-filter-list.json') as Record<string, unknown>
const albumFixture = fixture('album-list.json')

describe('mapFacets — recorded populated facets fixture (VAL-GW-005)', () => {
  it('maps camera/lens ids+names and derives hasRating from the rating KEY (D25)', () => {
    const facets = mapFacets(facetsFixture, albumFixture)
    expect(facets.camera).toEqual([
      { id: 180, name: 'Canon EOS R6' },
      { id: 182, name: 'ILCE-7M4' },
      { id: 183, name: 'NIKON D5500' },
      { id: 179, name: 'Pixel 5' },
      { id: 181, name: 'X-T5' },
    ])
    expect(facets.lens.length).toBeGreaterThan(0)
    expect(facets.hasRating).toBe(true) // facet enumerates values PRESENT; [0] = unrated
  })

  it('maps tag from general_tag and honest empty person (no faces in the library)', () => {
    const facets = mapFacets(facetsFixture, albumFixture)
    expect(Array.isArray(facets.tag)).toBe(true)
    expect(facets.person).toEqual([])
  })

  it('maps the empty album state honestly (AWAITING-MANUAL-FIXTURES)', () => {
    const facets = mapFacets(facetsFixture, albumFixture)
    expect(facets.album).toEqual([])
  })

  it('absent rating key → hasRating false', () => {
    const facets = mapFacets({ camera: [{ id: 1, name: 'X' }] }, albumFixture)
    expect(facets.hasRating).toBe(false)
    expect(facets.camera).toEqual([{ id: 1, name: 'X' }])
  })

  it('facet VALUES may legitimately be empty — mapped as honest empty arrays', () => {
    const facets = mapFacets(
      { camera: [], lens: [], general_tag: [], person: [], rating: [0] },
      albumFixture,
    )
    expect(facets.camera).toEqual([])
    expect(facets.lens).toEqual([])
    expect(facets.tag).toEqual([])
    expect(facets.hasRating).toBe(true)
  })

  it('maps facet time entries only through hasRating — time bounds stay official', () => {
    // The DTO has no time field; facet time bounds are NOT exposed (the UI
    // builds ranges from its own date inputs, §5.5). Assert no leakage.
    const flat = JSON.stringify(mapFacets(facetsFixture, albumFixture))
    expect(flat).not.toContain('start_time')
  })
})

describe('album cover mapping (AWAITING-MANUAL-FIXTURES shape per API_MAP §5)', () => {
  it('maps album rows: item_count → count, thumbnail unit_id/cache_key → cover fields', () => {
    const facets = mapFacets(facetsFixture, {
      list: [
        {
          id: 7,
          name: 'Mission Fixture',
          item_count: 10,
          additional: { thumbnail: { cache_key: '261000_1788000', unit_id: 261000 } },
        },
      ],
    })
    expect(facets.album).toEqual([
      { id: 7, name: 'Mission Fixture', count: 10, coverId: 261000, coverCacheKey: '261000_1788000' },
    ])
  })
})

describe('emptyFacets — shared-space 801 grace shape (VAL-GW-011)', () => {
  it('well-formed empty DTO with hasRating present', () => {
    expect(emptyFacets()).toEqual({
      person: [],
      camera: [],
      lens: [],
      tag: [],
      album: [],
      hasRating: false,
    })
  })
})
