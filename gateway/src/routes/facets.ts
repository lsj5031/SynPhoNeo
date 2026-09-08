import type { FastifyInstance, FastifyRequest } from 'fastify'
import { emptyFacets, mapFacets } from '../mapping/facets.js'
import { API, apiFor, requireSession, spaceOf, withSharedGrace } from './shared.js'

/**
 * GET /api/facets?space= (PRD §8.3) — Facets DTO incl. hasRating, cached per
 * space for FACET_TTL seconds (PRD §6.4, default 600; VAL-GW-015: two calls
 * within the window → exactly one Search.Filter list NAS call).
 */

function albumListParams(): Record<string, unknown> {
  return { additional: ['thumbnail'], offset: 0, limit: 1000 }
}

export default async function facetRoutes(app: FastifyInstance): Promise<void> {
  async function loadFacets(request: FastifyRequest, space: 'personal' | 'shared') {
    const session = requireSession(app, request)
    return withSharedGrace(space, () => emptyFacets(), async () => {
      // Sequential: the list-class semaphore caps NAS concurrency at 2, and
      // the facet payload needs both calls before the DTO is complete.
      const filterData = await app.dsm.call(apiFor(API.filter, space), 'list', {}, {
        sid: session.sid,
      })
      const albumData = await app.dsm.call(apiFor(API.album, space), 'list', albumListParams(), {
        sid: session.sid,
      })
      return mapFacets(filterData, albumData)
    })
  }

  app.get('/api/facets', async (request) => {
    const space = spaceOf(request.query as Record<string, unknown>)
    const cached = app.facets.get(space)
    if (cached !== undefined) return cached
    const facets = await loadFacets(request, space)
    // The graceful shared-empty shape caches too — the TTL bounds staleness.
    app.facets.set(space, facets)
    return facets
  })
}
