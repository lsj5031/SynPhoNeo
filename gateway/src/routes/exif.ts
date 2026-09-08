import type { FastifyInstance } from 'fastify'
import { GatewayError } from '../errors.js'
import { mapExif } from '../mapping/exif.js'
import { API, pathId, requireSession } from './shared.js'

/**
 * GET /api/exif/:id (PRD §8.3) — EXIF map for the lightbox line.
 * get_exif takes the ARRAY id spelling (the scalar form returns an empty
 * list — API_MAP §4.1); a bad id answers success + empty, mapped to 404
 * (API_MAP §4.9). Malformed ids → 400 without any NAS call (VAL-GW-029).
 * The surface has no space param (PRD §8.3): EXIF resolves in the personal
 * space; shared-space lightbox exif lands with the M3 space toggle work.
 */

export default async function exifRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/exif/:id', async (request) => {
    const session = requireSession(app, request)
    const { id } = request.params as { id: string }
    const itemId = pathId(id)

    const data = await app.dsm.call(API.item, 'get_exif', { id: [itemId] }, { sid: session.sid })
    const exif = mapExif(data)
    if (exif === null) throw new GatewayError(404, '照片不存在或没有 EXIF')
    return exif
  })
}
