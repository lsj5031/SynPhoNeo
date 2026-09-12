import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { mapAssetRow } from '../../../src/mapping/asset.js'

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(`test/fixtures/${name}`, 'utf8')) as unknown

const pageFixture = fixture('item-list-page.json') as { list: unknown[] }
const videoFixture = fixture('item-list-video-full-additional.json') as { list: unknown[] }
const keywordFixture = fixture('search-list-item-keyword.json') as { list: unknown[] }

describe('mapAssetRow — recorded fixtures (VAL-GW-002)', () => {
  it('maps a page row to the exact §8.3 Asset shape', () => {
    const { asset } = mapAssetRow(pageFixture.list[0], 'personal')
    expect(asset).toEqual({
      id: 260945,
      filename: 'IMG_20260828_233734.jpg', // D30: display filename (PRD §7.8)
      type: 'photo',
      takenAt: 1787960254,
      folderId: 10258,
      cacheKey: '260729_1787960',
      thumb: { sm: true, m: true, xl: true },
      width: 640,
      height: 480,
      orientation: 1,
    })
    // No raw official fields cross the DTO boundary (D30 exception: filename):
    const keys = Object.keys(asset).sort()
    expect(keys).toEqual(
      ['cacheKey', 'filename', 'folderId', 'height', 'id', 'orientation', 'takenAt', 'thumb', 'type', 'width'],
    )
    const flat = JSON.stringify(asset)
    for (const leaked of ['filesize', 'indexed_time', 'owner_user_id', 'additional']) {
      expect(flat).not.toContain(leaked)
    }
  })

  it('D30: filename passes through as a display string, empty when absent', () => {
    for (const row of [...pageFixture.list, ...keywordFixture.list]) {
      const { asset } = mapAssetRow(row, 'personal')
      expect(typeof asset.filename).toBe('string')
      expect(asset.filename.length).toBeGreaterThan(0)
    }
    expect(mapAssetRow({ id: 1, type: 'photo', time: 1, folder_id: 2 }, 'personal').asset.filename).toBe('')
  })

  it('never carries a rating field (D25 — rows have none, none is synthesized)', () => {
    for (const row of [...pageFixture.list, ...keywordFixture.list]) {
      expect('rating' in mapAssetRow(row, 'personal').asset).toBe(false)
    }
  })

  it('maps video rows: duration ms → seconds, converting thumbs not ready', () => {
    const { asset } = mapAssetRow(videoFixture.list[0], 'personal')
    expect(asset.type).toBe('video')
    expect(asset.duration).toBe(10) // official video_meta.duration = 10000 ms
    expect(asset.thumb).toEqual({ sm: false, m: false, xl: false }) // "converting"
  })

  it('maps keyword rows with the identical row shape (API_MAP §4.4)', () => {
    const { asset } = mapAssetRow(keywordFixture.list[0], 'personal')
    expect(asset.id).toBe(261322)
    expect(asset.type).toBe('photo')
    expect(asset.cacheKey).toBe('261106_1781624')
    expect(asset.thumb).toEqual({ sm: true, m: true, xl: true })
  })

  it('classifies live rows (API_MAP type enum pass-through)', () => {
    // No recorded fixture carries a live row (3 pairs in 20k) — the enum
    // pass-through per API_MAP §4.1 is exercised with the documented shape.
    const { asset } = mapAssetRow(
      {
        id: 1,
        type: 'live',
        time: 1700000000,
        folder_id: 2,
        additional: { thumbnail: { cache_key: '3_4', unit_id: 3, sm: 'ready', m: 'ready', xl: 'broken' } },
      },
      'personal',
    )
    expect(asset.type).toBe('live')
    expect(asset.thumb.xl).toBe(false)
  })

  it('rows without additional.thumbnail map honestly (empty key, all thumbs false)', () => {
    const { asset, side } = mapAssetRow({ id: 9, type: 'photo', time: 1, folder_id: 2 }, 'personal')
    expect(asset.cacheKey).toBe('')
    expect(asset.thumb).toEqual({ sm: false, m: false, xl: false })
    expect('width' in asset).toBe(false)
    expect(side).toBeUndefined()
  })

  it('extracts the D24 side entry (unit_id stays out of the DTO, kept server-side)', () => {
    const { asset, side } = mapAssetRow(pageFixture.list[0], 'personal')
    expect(asset).not.toHaveProperty('unitId')
    expect(side).toEqual({
      space: 'personal',
      unitId: 260729,
      cacheKey: '260729_1787960',
      thumb: { sm: true, m: true, xl: true },
    })
  })

  it('retains the observed space on the side entry (audit issue 3)', () => {
    expect(mapAssetRow(pageFixture.list[0], 'shared').side?.space).toBe('shared')
    expect(mapAssetRow(pageFixture.list[0], 'personal').side?.space).toBe('personal')
  })

  it('D28: takenAt passes through as-is (no ÷1000 fabrication, no correction)', () => {
    const { asset } = mapAssetRow({ id: 1, type: 'photo', time: 1685584, folder_id: 2 }, 'personal')
    expect(asset.takenAt).toBe(1685584)
  })
})
