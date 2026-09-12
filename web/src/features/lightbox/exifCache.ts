import { ApiError, getExif } from '../../api/client'
import type { ExifMap, Space } from '../../api/types'

/**
 * Session-level EXIF cache (VAL-LB-002): exactly one successful
 * `/api/exif/:id` fetch per item id — navigating away and back must not
 * re-fetch. 404 (the item has no EXIF — videos) stays cached as null so
 * revisits don't spam the NAS; any other failure (401 session expiry,
 * network) is evicted so the fetch re-issues after a re-login.
 *
 * Keyed by SPACE as well as id (audit issue 3): personal and shared items can
 * carry equal numeric ids, so one space's EXIF must never answer the other's.
 */

const cache = new Map<string, Promise<ExifMap | null>>()

function keyOf(id: number, space: Space): string {
  return `${space}:${id}`
}

export function fetchExifOnce(id: number, space: Space = 'personal'): Promise<ExifMap | null> {
  const key = keyOf(id, space)
  const hit = cache.get(key)
  if (hit !== undefined) return hit
  const promise = getExif(id, space).catch((error: unknown) => {
    if (!(error instanceof ApiError && error.status === 404)) cache.delete(key)
    return null
  })
  cache.set(key, promise)
  return promise
}

/** Test/session seam — clears every cached entry. */
export function clearExifCache(): void {
  cache.clear()
}
