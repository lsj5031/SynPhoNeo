import { ApiError, getExif, thumbUrl } from '../../api/client'
import type { ExifMap, Space } from '../../api/types'
import { appStore } from '../../app/store'

/** Bounded session LRU, including negative (404) and in-flight entries. */
export const EXIF_CACHE_LIMIT = 256
interface Entry {
  promise: Promise<ExifMap | null>
  controller: AbortController
  consumers: number
  settled: boolean
}
const cache = new Map<string, Entry>()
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

export function fetchExifOnce(id: number, space: Space = 'personal', signal?: AbortSignal): Promise<ExifMap | null> {
  if (signal?.aborted) return Promise.resolve(null)
  // Reuse the media URL's account namespace without another cookie parser.
  const key = thumbUrl(id, '', 'sm', space)
  const hit = cache.get(key)
  if (hit !== undefined) {
    cache.delete(key)
    cache.set(key, hit)
    return consume(hit, key, signal)
  }
  const started = generation
  const controller = new AbortController()
  const entry: Entry = { controller, consumers: 0, settled: false, promise: Promise.resolve(null) }
  const promise = getExif(id, space, controller.signal).then((map) => {
    return !controller.signal.aborted && started === generation && key === thumbUrl(id, '', 'sm', space) ? map : null
  }).catch((error: unknown) => {
    if (!(error instanceof ApiError && error.status === 404) && cache.get(key) === entry) cache.delete(key)
    return null
  }).finally(() => { entry.settled = true })
  entry.promise = promise
  cache.set(key, entry)
  if (cache.size > EXIF_CACHE_LIMIT) cache.delete(cache.keys().next().value!)
  return consume(entry, key, signal)
}

function consume(entry: Entry, key: string, signal?: AbortSignal): Promise<ExifMap | null> {
  if (entry.settled || !signal) {
    if (!entry.settled) entry.consumers++
    return entry.promise
  }
  entry.consumers++
  return new Promise(resolve => {
    let done = false
    const finish = (value: ExifMap | null) => {
      if (done) return
      done = true
      signal.removeEventListener('abort', abort)
      entry.consumers--
      if (!entry.settled && entry.consumers === 0) {
        if (cache.get(key) === entry) cache.delete(key)
        entry.controller.abort()
      }
      resolve(value)
    }
    const abort = () => finish(null)
    signal.addEventListener('abort', abort, { once: true })
    void entry.promise.then(finish)
  })
}

/** In-flight callers also discard results from the invalidated session. */
export function clearExifCache(): void {
  generation += 1
  for (const entry of cache.values()) entry.controller.abort()
  cache.clear()
}
