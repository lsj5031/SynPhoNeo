import { getFacets } from '../../api/client'
import type { Facets, Space } from '../../api/types'

/**
 * Front-end session cache for /api/facets (PRD §5.5 facet 缓存: 前端会话内缓存,
 * 打开弹层不重拉 — VAL-FLT-009), keyed per SPACE (VAL-EX-005/009): at most ONE
 * facets request per space per session, shared by the chip bar and every
 * dimension popover. Switching space refetches for the new space (personal
 * cached responses must NOT serve 共享 rendering); switching back hits the
 * personal entry without a second request. Subscribers (the chip bar) are
 * notified when any entry resolves so dimension buttons render per the real
 * facet-key availability (VAL-FLT-002). Reset on sign-out.
 */

type Listener = () => void

const cached = new Map<Space, Facets>()
const inflight = new Map<Space, Promise<Facets>>()
const listeners = new Set<Listener>()
const controllers = new Map<Space, AbortController>()
let generation = 0

function notify(): void {
  for (const listener of listeners) listener()
}

/** Cached facets for a space; null before that space's first fetch. */
export function getCachedFacets(space: Space): Facets | null {
  return cached.get(space) ?? null
}

/** Subscribe to cache resolution (the chip bar's availability gate). */
export function subscribeFacets(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Session-cached facets for a space — resolves immediately when loaded. */
export function loadFacets(space: Space): Promise<Facets> {
  const hit = cached.get(space)
  if (hit !== undefined) return Promise.resolve(hit)
  const pending = inflight.get(space)
  if (pending !== undefined) return pending
  const requestGeneration = generation
  const controller = new AbortController()
  controllers.set(space, controller)
  const request = getFacets(space, controller.signal)
    .then((facets) => {
      if (requestGeneration !== generation || controller.signal.aborted) throw new DOMException('Aborted', 'AbortError')
      cached.set(space, facets)
      notify()
      return facets
    })
    .finally(() => {
      if (inflight.get(space) === request) { inflight.delete(space); controllers.delete(space) }
    })
  inflight.set(space, request)
  return request
}

/**
 * Test seam: seed the cache with a recorded fixture (architecture §7 allows
 * recorded fixtures in component tests) — e.g. a facets shape with a key
 * removed to assert the facet-missing hide branch (VAL-FLT-002/UI-011).
 */
export function seedFacetsCache(facets: Facets, space: Space = 'personal'): void {
  cached.set(space, facets)
  inflight.delete(space)
  notify()
}

/** Drop the session cache for every space (sign-out — fresh sessions refetch). */
export function clearFacetsCache(): void {
  generation++
  for (const controller of controllers.values()) controller.abort()
  controllers.clear()
  cached.clear()
  inflight.clear()
  notify()
}
