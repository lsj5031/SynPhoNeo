import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { emptyFacets, mapFacets } from '../../../src/mapping/facets.js'

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(`test/fixtures/${name}`, 'utf8')) as unknown

const facetsFixture = fixture('search-filter-list.json') as Record<string, unknown>
const folderFixture = fixture('folder-list.json')

describe('mapFacets — recorded populated facets fixture (VAL-GW-005)', () => {
  it('maps camera/lens ids+names and derives hasRating from the rating KEY (D25)', () => {
    const facets = mapFacets(facetsFixture)
    // The live fixture may carry transient probe-workspace cameras (e.g.
    // ZZ-Probe from the EXIF-offset probe image) — assert the SEEDED cameras
    // are all present rather than exact equality.
    for (const seeded of [
      { id: 180, name: 'Canon EOS R6' },
      { id: 182, name: 'ILCE-7M4' },
      { id: 183, name: 'NIKON D5500' },
      { id: 179, name: 'Pixel 5' },
      { id: 181, name: 'X-T5' },
    ]) {
      expect(facets.camera).toContainEqual(seeded)
    }
    expect(facets.lens.length).toBeGreaterThan(0)
    expect(facets.hasRating).toBe(true) // facet enumerates values PRESENT; [0] = unrated
  })

  it('maps tag from general_tag and honest empty person (no faces in the library)', () => {
    const facets = mapFacets(facetsFixture)
    expect(Array.isArray(facets.tag)).toBe(true)
    expect(facets.person).toEqual([])
  })

  it('D31: never emits an album key — the album dimension is hidden (no fake data)', () => {
    const facets = mapFacets(facetsFixture)
    expect('album' in facets).toBe(false)
  })

  it('maps the folder facet from Folder list id=0 — year folders, leading slash stripped (VAL-FLT-016)', () => {
    const facets = mapFacets(facetsFixture, folderFixture)
    expect(facets.folder).toHaveLength(11)
    expect(facets.folder?.[0]).toEqual({ id: 10370, name: '2017' })
    expect(facets.folder?.some((f) => f.name === '2023')).toBe(true)
  })

  it('absent folder data → honest empty folder list', () => {
    expect(mapFacets(facetsFixture).folder).toEqual([])
  })

  it('absent rating key → hasRating false', () => {
    const facets = mapFacets({ camera: [{ id: 1, name: 'X' }] })
    expect(facets.hasRating).toBe(false)
    expect(facets.camera).toEqual([{ id: 1, name: 'X' }])
  })

  it('facet VALUES may legitimately be empty — mapped as honest empty arrays', () => {
    const facets = mapFacets({ camera: [], lens: [], general_tag: [], person: [], rating: [0] })
    expect(facets.camera).toEqual([])
    expect(facets.lens).toEqual([])
    expect(facets.tag).toEqual([])
    expect(facets.hasRating).toBe(true)
  })

  it('maps facet time entries only through hasRating — time bounds stay official', () => {
    // The DTO has no time field; facet time bounds are NOT exposed (the UI
    // builds ranges from its own date inputs, §5.5). Assert no leakage.
    const flat = JSON.stringify(mapFacets(facetsFixture))
    expect(flat).not.toContain('start_time')
  })
})

describe('emptyFacets — shared-space 801 grace shape (VAL-GW-011)', () => {
  it('well-formed empty DTO with hasRating present and no album key (D31)', () => {
    expect(emptyFacets()).toEqual({
      person: [],
      camera: [],
      lens: [],
      tag: [],
      folder: [],
      hasRating: false,
    })
    expect('album' in emptyFacets()).toBe(false)
  })
})