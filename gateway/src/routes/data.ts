import type { FastifyInstance } from 'fastify'
import { assetSideKey } from '../assetSideCache.js'
import { NasBadResponseError } from '../errors.js'
import { BucketCache } from '../caches.js'
import { mapAssetRow } from '../mapping/asset.js'
import { mapTimelineSections, pseudoBucket } from '../mapping/buckets.js'
import {
  isKeywordMode,
  keywordSearchParams,
  normalizeFilter,
  normalizeItemsBody,
  officialFilterParams,
} from '../officialFilter.js'
import { API, PAGE_ADDITIONAL, apiFor, requireSession, withSharedGrace } from './shared.js'

/**
 * POST /api/buckets · /api/items · /api/count (PRD §8.3).
 *
 * Routing (probe-determined, API_MAP):
 *  - keyword mode (q non-empty): Search.Search list_item/count_item ONLY —
 *    every other condition is ignored (D3); buckets = single pseudo-bucket.
 *  - otherwise buckets from Browse.Timeline get(_with_filter) (D23), items
 *    from Browse.Item list_with_filter, count from count_with_filter.
 *  - space=shared switches every call to the SYNO.FotoTeam.* prefix; the
 *    isolated account's 801 maps to graceful empty DTOs (VAL-GW-011/028).
 *
 * Buckets are cached per Filter with single-flight (VAL-GW-016/030); lists
 * are never cached (PRD §6.4).
 */

function listOf(data: unknown): unknown[] {
  if (data === null || typeof data !== 'object') throw new NasBadResponseError()
  const list = (data as { list?: unknown }).list
  if (!Array.isArray(list)) throw new NasBadResponseError()
  return list
}

function countOf(data: unknown): number {
  if (data === null || typeof data !== 'object') throw new NasBadResponseError()
  const count = (data as { count?: unknown }).count
  if (typeof count !== 'number') throw new NasBadResponseError()
  return count
}

function totalOf(data: unknown): { total: number } {
  return { total: countOf(data) }
}

export default async function dataRoutes(app: FastifyInstance): Promise<void> {
  app.post('/api/buckets', async (request) => {
    const session = requireSession(app, request)
    const filter = normalizeFilter(request.body)

    // Cache key = session namespace + the normalized Filter (includes q in
    // keyword mode) — two accounts never share bucket counts (audit issue 2).
    return app.buckets.run(BucketCache.key(session.cacheNs, filter), (signal) =>
      withSharedGrace(filter.space, () => [], async () => {
        if (isKeywordMode(filter)) {
          const count = await app.dsm.call(
            apiFor(API.search, filter.space),
            'count_item',
            keywordSearchParams(filter),
            { sid: session.sid, signal },
          )
          return pseudoBucket(countOf(count))
        }
        const params = officialFilterParams(filter)
        const method = Object.keys(params).length > 0 ? 'get_with_filter' : 'get'
        const data = await app.dsm.call(apiFor(API.timeline, filter.space), method, params, {
          sid: session.sid, signal,
        })
        return mapTimelineSections(data)
      }),
      request.workSignal,
    )
  })

  app.post('/api/items', async (request) => {
    const session = requireSession(app, request)
    const { filter, offset, limit } = normalizeItemsBody(request.body)

    const items = await withSharedGrace(filter.space, () => [], async () => {
      // Folder-direct browsing (folder view, 「含下级」 OFF): includeSub:false
      // routes to the PLAIN `list` API with a SCALAR folder_id — live-probed
      // 2026-09-10: folder_filter=[id] is always recursive, while the scalar
      // spelling returns ONLY the folder's direct items (month 01 = 334 both
      // ways; year 2023 = 0 direct vs 4009 recursive). The folder view sends
      // only {folderId, includeSub}, so no other conditions ride along here.
      const directFolder =
        filter.folderId !== undefined && filter.includeSub === false
      const call = isKeywordMode(filter)
        ? app.dsm.call(
            apiFor(API.search, filter.space),
            'list_item',
            {
              ...keywordSearchParams(filter),
              offset,
              limit,
              additional: PAGE_ADDITIONAL,
            },
            { sid: session.sid, signal: request.workSignal },
          )
        : directFolder
          ? app.dsm.call(
              apiFor(API.item, filter.space),
              'list',
              {
                folder_id: filter.folderId,
                offset,
                limit,
                sort_by: 'takentime',
                sort_direction: 'desc',
                additional: PAGE_ADDITIONAL,
              },
              { sid: session.sid, signal: request.workSignal },
            )
          : app.dsm.call(
              apiFor(API.item, filter.space),
              'list_with_filter',
              {
                offset,
                limit,
                sort_by: 'takentime',
                sort_direction: 'desc',
                additional: PAGE_ADDITIONAL,
                ...officialFilterParams(filter),
              },
              { sid: session.sid, signal: request.workSignal },
            )
      const rows = listOf(await call)
      return rows.map((row) => {
        // The side entry retains the space it was observed in (audit issue 3):
        // media/EXIF routes resolve their NAS prefix (and cache key) from it.
        const { asset, side } = mapAssetRow(row, filter.space)
        if (side !== undefined) {
          app.recentAssets.remember(assetSideKey(session.cacheNs, filter.space, asset.id), side)
        }
        return asset
      })
    })

    return { offset, items }
  })

  app.post('/api/count', async (request) => {
    const session = requireSession(app, request)
    const filter = normalizeFilter(request.body)

    return withSharedGrace(filter.space, () => ({ total: 0 }), async () => {
      if (isKeywordMode(filter)) {
        const count = await app.dsm.call(
          apiFor(API.search, filter.space),
          'count_item',
          keywordSearchParams(filter),
          { sid: session.sid, signal: request.workSignal },
        )
        return totalOf(count)
      }
      // Folder-direct count (「含下级」 OFF): the scalar folder_id spelling on
      // the plain `count` API — direct items only (probe 2026-09-10).
      if (filter.folderId !== undefined && filter.includeSub === false) {
        const count = await app.dsm.call(
          apiFor(API.item, filter.space),
          'count',
          { folder_id: filter.folderId },
          { sid: session.sid, signal: request.workSignal },
        )
        return totalOf(count)
      }
      const count = await app.dsm.call(
        apiFor(API.item, filter.space),
        'count_with_filter',
        officialFilterParams(filter),
        { sid: session.sid, signal: request.workSignal },
      )
      return totalOf(count)
    })
  })
}
