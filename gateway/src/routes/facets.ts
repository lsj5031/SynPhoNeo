import type { FastifyInstance } from 'fastify'
import type { SessionData } from '../sessions.js'
import { emptyFacets, mapFacets } from '../mapping/facets.js'
import { API, apiFor, requireSession, spaceOf, withSharedGrace } from './shared.js'

/**
 * GET /api/facets?space= (PRD §8.3) — Facets DTO incl. hasRating, cached per
 * space for FACET_TTL seconds (PRD §6.4, default 600; VAL-GW-015: two calls
 * within the window → exactly one Search.Filter list NAS call).
 */

export default async function facetRoutes(app: FastifyInstance): Promise<void> {
  async function loadFacets(session: SessionData, space: 'personal' | 'shared') {
    return withSharedGrace(space, () => emptyFacets(), async () => {
      // Sequential: the list-class semaphore caps NAS concurrency at 2, and
      // the facet payload needs both calls before the DTO is complete. The
      // album facet is NOT fetched (D31 hides the album dimension).
      const filterData = await app.dsm.call(apiFor(API.filter, space), 'list', {}, {
        sid: session.sid,
      })
      // Folder facet (VAL-FLT-016): root year folders. `offset` is REQUIRED
      // on this build (omitting it → error 120, API_MAP §4.6).
      const folderData = await app.dsm.call(
        apiFor(API.folder, space),
        'list',
        { id: 0, offset: 0, limit: 100 },
        { sid: session.sid },
      )
      return mapFacets(filterData, folderData)
    })
  }

  app.get('/api/facets', async (request) => {
    // Session auth FIRST — a warm cache must never serve unauthenticated data
    // (VAL-AUTH-015: no-cookie / logged-out-cookie → 401 even during FACET_TTL).
    const session = requireSession(app, request)
    const space = spaceOf(request.query as Record<string, unknown>)
    const cached = app.facets.get(space)
    if (cached !== undefined) return cached
    const facets = await loadFacets(session, space)
    // The graceful shared-empty shape caches too — the TTL bounds staleness.
    app.facets.set(space, facets)
    return facets
  })
}
