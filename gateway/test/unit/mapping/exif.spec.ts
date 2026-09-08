import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { mapExif } from '../../../src/mapping/exif.js'

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(`test/fixtures/${name}`, 'utf8')) as unknown

const exifFixture = fixture('item-get-exif.json')

describe('mapExif — recorded get_exif fixture (VAL-GW-022)', () => {
  it('maps raw EXIF tag pairs into the display map', () => {
    const map = mapExif(exifFixture)
    expect(map).not.toBeNull()
    expect(map?.Model).toBe('X-T5')
    expect(map?.Manufacturer).toBe('FUJIFILM')
    expect(map?.['Lens Model']).toBe('XF 23mm')
    expect(map?.['Date and Time (original)']).toBe('2026:08:28 23:37:34')
  })

  it('empty/absent result → null (gateway maps to 404, API_MAP §4.9)', () => {
    expect(mapExif({ list: [] })).toBeNull()
    expect(mapExif({})).toBeNull()
    expect(mapExif(null)).toBeNull()
  })

  it('row without an exif array → null', () => {
    expect(mapExif({ list: [{ id: 1 }] })).toBeNull()
  })
})
