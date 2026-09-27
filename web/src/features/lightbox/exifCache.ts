import { ApiError, getExif, thumbUrl } from '../../api/client'
import type { ExifMap, Space } from '../../api/types'
import { appStore } from '../../app/store'

/** Bounded session LRU, including negative (404) and in-flight entries. */
export const EXIF_CACHE_LIMIT = 256
const cache = new Map<string, Promise<ExifMap | null>>()
let generation = 0

const state = appStore.getState()
let session = JSON.stringify([state.accountName, state.authenticated, state.sessionEpoch])

// Logout/account changes and inline re-login invalidate even pending results.
appStore.subscribe(() => {
  const state = appStore.getState()
  const next = JSON.stringify([state.accountName, state.authenticated, state.sessionEpoch])
  if (next !== session) {
    session = next
    clearExifCache()
  }
})

export function fetchExifOnce(id: number, space: Space = 'personal'): Promise<ExifMap | null> {
  // Reuse the media URL's account namespace without another cookie parser.
  const key = thumbUrl(id, '', 'sm', space)
  const hit = cache.get(key)
  if (hit !== undefined) {
    cache.delete(key)
    cache.set(key, hit)
    return hit
  }
  const started = generation
  const promise = getExif(id, space).then((map) => {
    return started === generation && key === thumbUrl(id, '', 'sm', space) ? map : null
  }).catch((error: unknown) => {
    if (!(error instanceof ApiError && error.status === 404) && cache.get(key) === promise) cache.delete(key)
    return null
  })
  cache.set(key, promise)
  if (cache.size > EXIF_CACHE_LIMIT) cache.delete(cache.keys().next().value!)
  return promise
}

/** In-flight callers also discard results from the invalidated session. */
export function clearExifCache(): void {
  generation += 1
  cache.clear()
}
