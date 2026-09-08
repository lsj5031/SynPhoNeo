import type { Asset, ExifMap } from '../../api/types'

/**
 * EXIF line (PRD §5.6/§7.6): 「2023-05-12 14:03 · Sony ILCE-7M4 · FE 35mm
 * F1.4 GM · f/1.4 · 1/250 · ISO 100」 — segments in PRD order joined by
 * ` · `. Missing fields are skipped: no placeholder copy, no empty runs
 * (VAL-LB-003). The date segment is the item's takenAt rendered in UTC
 * (D12, VAL-LB-004); every other segment comes from the gateway's raw EXIF
 * tag map (API_MAP §4.1 — get_exif key/value pairs).
 */

/** D12 UTC formatting: `YYYY-MM-DD HH:mm` from epoch seconds — never local. */
export function formatUtcDateTime(takenAt: number): string {
  const iso = new Date(takenAt * 1000).toISOString()
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)}`
}

/** First non-empty value among the keys matching any of the patterns. */
function pick(exif: ExifMap, patterns: RegExp[]): string | null {
  for (const pattern of patterns) {
    for (const [key, value] of Object.entries(exif)) {
      if (pattern.test(key) && value.trim() !== '') return value.trim()
    }
  }
  return null
}

/** Make + Model joined; a Model already carrying the Make is not doubled. */
function cameraSegment(exif: ExifMap): string | null {
  const make = pick(exif, [/^manufacturer$/i, /^make$/i])
  const model = pick(exif, [/^model$/i])
  if (make !== null && model !== null) {
    return model.toLowerCase().startsWith(make.toLowerCase()) ? model : `${make} ${model}`
  }
  return model ?? make
}

/** Normalizes to `f/<number>` (raw values arrive as `1.4` or `f/1.4`). */
function apertureSegment(exif: ExifMap): string | null {
  const value = pick(exif, [/f.?number/i, /aperture/i])
  if (value === null) return null
  const number = value.replace(/^f\s*\/\s*/i, '')
  return number === '' ? null : `f/${number}`
}

/** Normalizes to `ISO <number>` (raw values arrive as `100` or `ISO 100`). */
function isoSegment(exif: ExifMap): string | null {
  const value = pick(exif, [/\biso/i, /photographic sensitivity/i])
  if (value === null) return null
  const number = value.replace(/^iso\s*/i, '')
  return number === '' ? null : `ISO ${number}`
}

/**
 * Builds the lightbox EXIF line for one asset. `exif` may be null (the fetch
 * failed or the item has no EXIF — videos) — the date segment still renders.
 */
export function formatExifLine(asset: Asset, exif: ExifMap | null): string {
  const segments = [
    formatUtcDateTime(asset.takenAt),
    exif === null ? null : cameraSegment(exif),
    exif === null ? null : pick(exif, [/lens/i]),
    exif === null ? null : apertureSegment(exif),
    exif === null ? null : pick(exif, [/exposure|shutter/i]),
    exif === null ? null : isoSegment(exif),
  ]
  return segments
    .filter((segment): segment is string => segment !== null && segment !== '')
    .join(' · ')
}
