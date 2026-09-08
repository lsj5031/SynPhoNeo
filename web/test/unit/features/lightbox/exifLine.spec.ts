import { describe, expect, it } from 'vitest'
import type { Asset, ExifMap } from '../../../../src/api/types'
import { formatExifLine, formatUtcDateTime } from '../../../../src/features/lightbox/exifLine'

/**
 * EXIF line builder (PRD §5.6/§7.6): 「2023-05-12 14:03 · Sony ILCE-7M4 · FE
 * 35mm F1.4 GM · f/1.4 · 1/250 · ISO 100」 — segments joined by ` · `, missing
 * fields skipped with NO placeholder and NO double separator (VAL-LB-003);
 * the date segment is the item's takenAt formatted in UTC (D12, VAL-LB-004).
 */

/** 2023-05-12 12:00:00 UTC in epoch seconds (D12 reference instant). */
const TAKEN_AT = 1683892800

function asset(overrides: Partial<Asset> = {}): Asset {
  return {
    id: 1,
    filename: 'IMG_20230512_120000.jpg',
    type: 'photo',
    takenAt: TAKEN_AT,
    folderId: 1,
    cacheKey: '1_0',
    thumb: { sm: true, m: true, xl: true },
    ...overrides,
  }
}

describe('formatUtcDateTime (D12 UTC formatting)', () => {
  it('formats takenAt as YYYY-MM-DD HH:mm in UTC, never browser-local', () => {
    // 1683888000 = 2023-05-12 12:00 UTC. In a UTC+8 browser the local wall
    // clock would be 20:00 — the UTC rendering must NOT shift.
    expect(formatUtcDateTime(TAKEN_AT)).toBe('2023-05-12 12:00')
  })

  it('matches the ISO UTC rendering of the same instant (property check)', () => {
    for (const seconds of [0, 1683888000, 951782400, 4102444800]) {
      const iso = new Date(seconds * 1000).toISOString()
      expect(formatUtcDateTime(seconds)).toBe(`${iso.slice(0, 10)} ${iso.slice(11, 16)}`)
    }
  })
})

describe('formatExifLine (PRD §5.6 format + skip rules)', () => {
  it('renders the full Sony format with all segments in PRD order', () => {
    const exif: ExifMap = {
      Manufacturer: 'Sony',
      Model: 'ILCE-7M4',
      'Lens Model': 'FE 35mm F1.4 GM',
      'F Number': 'f/1.4',
      'Exposure Time': '1/250',
      ISO: '100',
    }
    expect(formatExifLine(asset(), exif)).toBe(
      '2023-05-12 12:00 · Sony ILCE-7M4 · FE 35mm F1.4 GM · f/1.4 · 1/250 · ISO 100',
    )
  })

  it('a Pixel 5 photo (no lens tag) shows NO lens segment and no empty run', () => {
    const exif: ExifMap = { Manufacturer: 'Google', Model: 'Pixel 5', ISO: '100' }
    const line = formatExifLine(asset(), exif)
    expect(line).toBe('2023-05-12 12:00 · Google Pixel 5 · ISO 100')
    expect(line).not.toContain('· ·')
  })

  it('skips missing intermediate fields without double separators', () => {
    const exif: ExifMap = { Manufacturer: 'SONY', Model: 'ILCE-7M4', 'Lens Model': 'FE 35mm F1.4 GM' }
    const line = formatExifLine(asset(), exif)
    expect(line).toBe('2023-05-12 12:00 · SONY ILCE-7M4 · FE 35mm F1.4 GM')
    expect(line).not.toContain('· ·')
  })

  it('shows only the date when the EXIF map is absent (video with no still-EXIF)', () => {
    expect(formatExifLine(asset(), null)).toBe('2023-05-12 12:00')
    expect(formatExifLine(asset(), {})).toBe('2023-05-12 12:00')
  })

  it('never renders placeholder copy (未知 / — / empty segments)', () => {
    const exif: ExifMap = { Model: 'ILCE-7M4', 'F Number': '', 'Exposure Time': '1/250' }
    const line = formatExifLine(asset(), exif)
    expect(line).not.toContain('未知')
    expect(line).not.toContain('—')
    expect(line).not.toContain('· ·')
    expect(line).toBe('2023-05-12 12:00 · ILCE-7M4 · 1/250')
  })

  it('joins Make + Model but does not duplicate a Model that already carries the Make', () => {
    const exif: ExifMap = { Manufacturer: 'Canon', Model: 'Canon EOS R6' }
    expect(formatExifLine(asset(), exif)).toBe('2023-05-12 12:00 · Canon EOS R6')
  })

  it('normalizes aperture and ISO values to the PRD shapes', () => {
    const exif: ExifMap = { 'F Number': '1.4', ISO: 'ISO 100', Manufacturer: 'Sony', Model: 'ILCE-7M4' }
    expect(formatExifLine(asset(), exif)).toBe('2023-05-12 12:00 · Sony ILCE-7M4 · f/1.4 · ISO 100')
  })

  it('accepts the alternate raw tag spellings (LensModel, ApertureValue, Shutter)', () => {
    const exif: ExifMap = {
      Model: 'ILCE-7M4',
      LensModel: 'FE 35mm F1.4 GM',
      ApertureValue: 'f/2.8',
      'Shutter Speed': '1/500',
      'ISO Speed Rating': '200',
    }
    expect(formatExifLine(asset(), exif)).toBe(
      '2023-05-12 12:00 · ILCE-7M4 · FE 35mm F1.4 GM · f/2.8 · 1/500 · ISO 200',
    )
  })
})
