import { ApiError, getExif } from '../../api/client'
import type { ExifMap } from '../../api/types'

/**
 * Session-level EXIF cache (VAL-LB-002): exactly one successful
 * `/api/exif/:id` fetch per item id — navigating away and back must not
 * re-fetch. 404 (the item has no EXIF — videos) stays cached as null so
 * revisits don't spam the NAS; any other failure (401 session expiry,
 * network) is evicted so the fetch re-issues after a re-login.
 */

const cache = new Map<number, Promise<ExifMap | null>>()

export function fetchExifOnce(id: number): Promise<ExifMap | null> {
  const hit = cache.get(id)
  if (hit !== undefined) return hit
  const promise = getExif(id).catch((error: unknown) => {
    if (!(error instanceof ApiError && error.status === 404)) cache.delete(id)
    return null
  })
  cache.set(id, promise)
  return promise
}

/** Test/session seam — clears every cached entry. */
export function clearExifCache(): void {
  cache.clear()
}
