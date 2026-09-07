import { describe, expect, it } from 'vitest'
import { buildExifApp1, formatExifDateTime, readExifTags, spliceExifIntoJpeg } from '../../src/fixtures/exif.js'

// Minimal synthetic JPEG: SOI + APP0(JFIF) + a tiny body + EOI markers.
function fakeJpeg(): Buffer {
  const app0Body = Buffer.from('JFIF\0\x01\x00\x00\x00\x00\x00\x00\x00\x00', 'latin1')
  const app0 = Buffer.concat([Buffer.from([0xff, 0xe0, 0x00, 0x10]), app0Body])
  const body = Buffer.from([0xff, 0xda, 0x00, 0x02, 0x11, 0xff, 0xd9])
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app0, body])
}

describe('formatExifDateTime', () => {
  it('formats with zero padding and colon date separator', () => {
    expect(
      formatExifDateTime({ year: 2023, month: 5, day: 12, hour: 14, minute: 3, second: 7 }),
    ).toBe('2023:05:12 14:03:07')
  })
})

describe('buildExifApp1 + spliceExifIntoJpeg', () => {
  const fields = {
    make: 'SONY',
    model: 'ILCE-7M4',
    lensModel: 'FE 35mm F1.4 GM',
    dateTimeOriginal: '2023:05:12 14:03:07',
  }

  it('splices APP1 after APP0 and the tags parse back', () => {
    const jpeg = spliceExifIntoJpeg(fakeJpeg(), buildExifApp1(fields))
    expect(jpeg.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]))
    const tags = readExifTags(jpeg)
    expect(tags.get(0x010f)).toBe('SONY') // Make
    expect(tags.get(0x0110)).toBe('ILCE-7M4') // Model
    expect(tags.get(0x9003)).toBe('2023:05:12 14:03:07') // DateTimeOriginal
    expect(tags.get(0xa434)).toBe('FE 35mm F1.4 GM') // LensModel
    expect(tags.get(0x0112)).toBe(1) // Orientation
  })

  it('omits the LensModel tag entirely when lens is null (Google Pixel 5)', () => {
    const jpeg = spliceExifIntoJpeg(fakeJpeg(), buildExifApp1({ ...fields, lensModel: undefined }))
    const tags = readExifTags(jpeg)
    expect(tags.has(0xa434)).toBe(false)
    expect(tags.get(0x0110)).toBe('ILCE-7M4')
  })

  it('replaces any pre-existing APP1 instead of stacking', () => {
    const first = spliceExifIntoJpeg(fakeJpeg(), buildExifApp1(fields))
    const second = spliceExifIntoJpeg(first, buildExifApp1({ ...fields, make: 'Canon' }))
    const tags = readExifTags(second)
    expect(tags.get(0x010f)).toBe('Canon')
    expect(second.toString('latin1').split('Exif\0').length - 1).toBe(1)
  })

  it('rejects non-JPEG input', () => {
    expect(() => spliceExifIntoJpeg(Buffer.from('not a jpeg'), buildExifApp1(fields))).toThrowError(/not a JPEG/)
  })
})
