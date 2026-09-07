/**
 * Minimal EXIF (APP1) builder + parser for generated fixture JPEGs.
 *
 * ImageMagick cannot write EXIF from scratch, so the generator splices a
 * hand-built APP1 segment after the JPEG header. We only ever need a tiny,
 * controlled tag set — Make / Model / Orientation / DateTime in IFD0 and
 * DateTimeOriginal / LensModel in the Exif IFD — and explicitly NO GPS IFD
 * (geocoding is out of scope for the mission's synthetic library).
 */

export interface ExifFields {
  make: string
  model: string
  /** EXIF DateTimeOriginal, `YYYY:MM:DD HH:MM:SS`. */
  dateTimeOriginal: string
  /** LensModel tag 0xA434 — omitted entirely when absent (e.g. Google Pixel 5). */
  lensModel?: string
  /**
   * OffsetTimeOriginal tag 0x9010 (`+HH:MM`) — timezone offset of
   * DateTimeOriginal. Omitted when the source camera stores none (probe kit
   * uses it to test DSM's offset handling; architecture §6 libraries have none).
   */
  offsetTimeOriginal?: string
}

/** Formats plan date parts as the EXIF datetime string (`YYYY:MM:DD HH:MM:SS`). */
export function formatExifDateTime(parts: {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
}): string {
  const p2 = (n: number) => String(n).padStart(2, '0')
  return (
    `${String(parts.year).padStart(4, '0')}:${p2(parts.month)}:${p2(parts.day)} ` +
    `${p2(parts.hour)}:${p2(parts.minute)}:${p2(parts.second)}`
  )
}

// ---- TIFF constants -------------------------------------------------------

const TYPE_ASCII = 2
const TYPE_SHORT = 3
const TYPE_LONG = 4

const TAG_MAKE = 0x010f
const TAG_MODEL = 0x0110
const TAG_ORIENTATION = 0x0112
const TAG_DATETIME = 0x0132
const TAG_EXIF_IFD_POINTER = 0x8769
const TAG_DATE_TIME_ORIGINAL = 0x9003
const TAG_OFFSET_TIME_ORIGINAL = 0x9010
const TAG_LENS_MODEL = 0xa434

export const EXIF_TAG_NAMES: Record<number, string> = {
  [TAG_MAKE]: 'Make',
  [TAG_MODEL]: 'Model',
  [TAG_ORIENTATION]: 'Orientation',
  [TAG_DATETIME]: 'DateTime',
  [TAG_EXIF_IFD_POINTER]: 'ExifIFDPointer',
  [TAG_DATE_TIME_ORIGINAL]: 'DateTimeOriginal',
  [TAG_OFFSET_TIME_ORIGINAL]: 'OffsetTimeOriginal',
  [TAG_LENS_MODEL]: 'LensModel',
}

interface Entry {
  tag: number
  type: number
  count: number
  /** Encoded 4-byte value field (inline value or heap offset, little-endian). */
  field: Buffer
  /** ASCII payload when the value lives in the entry heap. */
  data?: Buffer
}

interface PendingIfd {
  entries: Entry[]
}

function inlineEntry(tag: number, type: number, value: number): Entry {
  const field = Buffer.alloc(4)
  if (type === TYPE_SHORT) field.writeUInt16LE(value, 0)
  else if (type === TYPE_LONG) field.writeUInt32LE(value, 0)
  else throw new Error(`inline entry only supports SHORT/LONG (tag 0x${tag.toString(16)})`)
  return { tag, type, count: 1, field }
}

function asciiEntry(ifd: PendingIfd, tag: number, value: string): void {
  // ASCII values include the terminating NUL.
  const data = Buffer.from(value + '\0', 'latin1')
  const field = Buffer.alloc(4) // heap offset patched during layout
  ifd.entries.push({ tag, type: TYPE_ASCII, count: data.length, field, data })
}

function writeIfd(
  out: Buffer,
  offset: number,
  ifd: PendingIfd,
  heapStart: number,
  nextIfdOffset: number,
): void {
  // TIFF requires entries sorted by tag — sort here so callers need not care.
  const sorted = [...ifd.entries].sort((a, b) => a.tag - b.tag)
  // Assign heap offsets FIRST (patches entry.field in place) and copy the
  // ASCII payloads, THEN write the IFD table so it carries patched fields.
  let heapAt = heapStart
  for (const entry of sorted) {
    if (!entry.data) continue
    entry.field.writeUInt32LE(heapAt, 0)
    entry.data.copy(out, heapAt)
    heapAt += entry.data.length
    if (heapAt % 2 === 1) heapAt++ // TIFF word alignment
  }
  out.writeUInt16LE(sorted.length, offset)
  let at = offset + 2
  for (const entry of sorted) {
    out.writeUInt16LE(entry.tag, at)
    out.writeUInt16LE(entry.type, at + 2)
    out.writeUInt32LE(entry.count, at + 4)
    entry.field.copy(out, at + 8)
    at += 12
  }
  out.writeUInt32LE(nextIfdOffset, at) // next IFD (0 = none)
}

/**
 * Builds a complete APP1 segment (`FFE1 <len> "Exif\0\0" <TIFF>`) ready to
 * splice into a JPEG right after the SOI/APP0 markers.
 */
export function buildExifApp1(fields: ExifFields): Buffer {
  const ifd0: PendingIfd = { entries: [] }
  const exifIfd: PendingIfd = { entries: [] }

  asciiEntry(ifd0, TAG_MAKE, fields.make)
  asciiEntry(ifd0, TAG_MODEL, fields.model)
  ifd0.entries.push(inlineEntry(TAG_ORIENTATION, TYPE_SHORT, 1))
  // DateTime uses the same "YYYY:MM:DD HH:MM:SS" shape as DateTimeOriginal.
  asciiEntry(ifd0, TAG_DATETIME, fields.dateTimeOriginal)
  ifd0.entries.push(inlineEntry(TAG_EXIF_IFD_POINTER, TYPE_LONG, 0)) // patched below
  asciiEntry(exifIfd, TAG_DATE_TIME_ORIGINAL, fields.dateTimeOriginal)
  if (fields.offsetTimeOriginal !== undefined) asciiEntry(exifIfd, TAG_OFFSET_TIME_ORIGINAL, fields.offsetTimeOriginal)
  if (fields.lensModel !== undefined) asciiEntry(exifIfd, TAG_LENS_MODEL, fields.lensModel)

  // --- layout pass (compute offsets; the TIFF header is 8 bytes) ---
  const sizeOfIfd = (ifd: PendingIfd) => 2 + 12 * ifd.entries.length + 4
  const heapBytes = (ifd: PendingIfd) =>
    ifd.entries.reduce((n, e) => (e.data ? n + e.data.length + (e.data.length % 2) : n), 0)

  const ifd0Offset = 8
  const ifd0Heap = ifd0Offset + sizeOfIfd(ifd0)
  const exifIfdOffset = ifd0Heap + heapBytes(ifd0)
  const exifIfdHeap = exifIfdOffset + sizeOfIfd(exifIfd)
  const tiffLength = exifIfdHeap + heapBytes(exifIfd)

  const tiff = Buffer.alloc(tiffLength)
  tiff.write('II', 0, 'latin1')
  tiff.writeUInt16LE(42, 2)
  tiff.writeUInt32LE(ifd0Offset, 4)

  const exifPointer = ifd0.entries.find((e) => e.tag === TAG_EXIF_IFD_POINTER)
  if (!exifPointer) throw new Error('EXIF IFD pointer missing')
  exifPointer.field.writeUInt32LE(exifIfdOffset, 0)

  writeIfd(tiff, ifd0Offset, ifd0, ifd0Heap, exifIfdOffset)
  writeIfd(tiff, exifIfdOffset, exifIfd, exifIfdHeap, 0)

  // --- APP1 wrapper (JPEG segment lengths are big-endian) ---
  const payload = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff])
  const segment = Buffer.alloc(4 + payload.length)
  segment.writeUInt8(0xff, 0)
  segment.writeUInt8(0xe1, 1)
  segment.writeUInt16BE(payload.length + 2, 2)
  payload.copy(segment, 4)
  return segment
}

// ---- JPEG splicing --------------------------------------------------------

/**
 * Inserts `app1` into a JPEG byte stream. Any pre-existing APP1 is dropped;
 * the segment lands after JFIF APP0 when present, otherwise directly after
 * SOI. Throws when the buffer is not a JPEG.
 */
export function spliceExifIntoJpeg(jpeg: Buffer, app1: Buffer): Buffer {
  if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) throw new Error('not a JPEG (missing SOI)')
  let at = 2
  let insertAt = 2
  while (at + 4 <= jpeg.length) {
    if (jpeg[at] !== 0xff) throw new Error(`corrupt JPEG: expected marker at ${at}`)
    const marker = jpeg[at + 1]
    if (marker === 0xd9 || marker === 0xda) break // EOI / SOS — header scan done
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      at += 2 // standalone markers carry no length
      continue
    }
    const len = jpeg.readUInt16BE(at + 2)
    if (marker === 0xe1) {
      // drop any pre-existing APP1 and insert at the current boundary
      return Buffer.concat([jpeg.subarray(0, insertAt), app1, jpeg.subarray(at + 2 + len)])
    }
    at += 2 + len
    if (marker === 0xe0) insertAt = at // keep APP1 right after APP0
  }
  return Buffer.concat([jpeg.subarray(0, insertAt), app1, jpeg.subarray(insertAt)])
}

// ---- Tiny reader (generator self-check + tests) ----------------------------

/** Parses the tags of both IFDs of the FIRST Exif APP1 segment into a flat map. */
export function readExifTags(jpeg: Buffer): Map<number, string | number> {
  const tags = new Map<number, string | number>()
  if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) throw new Error('not a JPEG')
  let at = 2
  let tiff: Buffer | undefined
  while (at + 4 <= jpeg.length) {
    if (jpeg[at] !== 0xff) throw new Error(`corrupt JPEG: expected marker at ${at}`)
    const marker = jpeg[at + 1]
    if (marker === 0xda) break
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      at += 2
      continue
    }
    const len = jpeg.readUInt16BE(at + 2)
    if (marker === 0xe1) {
      const payload = jpeg.subarray(at + 4, at + 2 + len)
      if (payload.subarray(0, 6).toString('latin1') === 'Exif\0\0') tiff = payload.subarray(6)
      break
    }
    at += 2 + len
  }
  if (!tiff) return tags

  const little = tiff.toString('latin1', 0, 2) === 'II'
  const u16 = (o: number) => (little ? tiff!.readUInt16LE(o) : tiff!.readUInt16BE(o))
  const u32 = (o: number) => (little ? tiff!.readUInt32LE(o) : tiff!.readUInt32BE(o))

  const readIfd = (offset: number): number => {
    const count = u16(offset)
    const next = u32(offset + 2 + 12 * count)
    for (let i = 0; i < count; i++) {
      const e = offset + 2 + 12 * i
      const tag = u16(e)
      const type = u16(e + 2)
      const n = u32(e + 4)
      const sizes: Record<number, number> = { 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 10: 8 }
      const size = (sizes[type] ?? 1) * n
      const valueAt = size <= 4 ? e + 8 : u32(e + 8)
      if (type === TYPE_ASCII) {
        tags.set(tag, tiff!.toString('latin1', valueAt, valueAt + n).replace(/\0+$/, ''))
      } else if (type === TYPE_SHORT && n === 1) {
        tags.set(tag, u16(valueAt))
      } else if (type === TYPE_LONG && n === 1) {
        tags.set(tag, u32(valueAt))
      } else {
        tags.set(tag, Number.NaN) // present but not decoded
      }
    }
    return next
  }

  const ifd0 = u32(4)
  readIfd(ifd0)
  // The Exif IFD is located via the ExifIFDPointer tag (standard).
  const exifPointer = tags.get(TAG_EXIF_IFD_POINTER)
  if (typeof exifPointer === 'number' && !Number.isNaN(exifPointer) && exifPointer > 0) {
    readIfd(exifPointer)
  }
  return tags
}
