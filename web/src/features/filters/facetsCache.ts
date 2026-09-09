import { getFacets } from '../../api/client'
import type { Facets } from '../../api/types'

/**
 * Front-end session cache for /api/facets (PRD §5.5 facet 缓存: 前端会话内缓存,
 * 打开弹层不重拉 — VAL-FLT-009). At most ONE facets request per session, shared
 * by the chip bar and every dimension popover; subscribers (the chip bar) are
 * notified when the cache resolves so dimension buttons render per the real
 * facet-key availability (VAL-FLT-002). Reset on sign-out.
 */

type Listener = () => void

let cached: Facets | null = null
let inflight: Promise<Facets> | null = null
const listeners = new Set<Listener>()

function notify(): void {
  for (const listener of listeners) listener()
}

/** Currently cached facets; null before the first successful fetch. */
export function getCachedFacets(): Facets | null {
  return cached
}

/** Subscribe to cache resolution (the chip bar's availability gate). */
export function subscribeFacets(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Session-cached facets — resolves immediately when already loaded. */
export function loadFacets(space: 'personal' | 'shared'): Promise<Facets> {
  if (cached !== null) return Promise.resolve(cached)
  if (inflight === null) {
    inflight = getFacets(space)
      .then((facets) => {
        cached = facets
        notify()
        return facets
      })
      .finally(() => {
        inflight = null
      })
  }
  return inflight
}

/**
 * Test seam: seed the cache with a recorded fixture (architecture §7 allows
 * recorded fixtures in component tests) — e.g. a facets shape with a key
 * removed to assert the facet-missing hide branch (VAL-FLT-002/UI-011).
 */
export function seedFacetsCache(facets: Facets): void {
  cached = facets
  inflight = null
  notify()
}

/** Drop the session cache (sign-out — a fresh session must refetch). */
export function clearFacetsCache(): void {
  cached = null
  inflight = null
  notify()
}