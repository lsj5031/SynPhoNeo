import type { ExifMap } from '../dto.js'

/**
 * Browse.Item get_exif (id=[<id>], ARRAY spelling — the scalar form returns an
 * empty list) → ExifMap (API_MAP §4.1). Returns null when the NAS answers
 * success with an empty/absent result — the gateway maps that to 404 itself
 * (API_MAP §4.9: bad id is NOT an error at the NAS).
 */

interface ExifRow {
  id?: unknown
  exif?: { key?: unknown; value?: unknown }[] | unknown
}

export function mapExif(data: unknown): ExifMap | null {
  const list = (data ?? {}) as { list?: ExifRow[] | unknown }
  if (!Array.isArray(list.list)) return null
  for (const row of list.list as ExifRow[]) {
    if (!Array.isArray(row?.exif)) continue
    const map: ExifMap = {}
    for (const tag of row.exif as { key?: unknown; value?: unknown }[]) {
      if (typeof tag?.key !== 'string') continue
      map[tag.key] = typeof tag.value === 'string' ? tag.value : String(tag.value ?? '')
    }
    return map
  }
  return null
}
