import type { FastifyInstance } from 'fastify'
import { GatewayError, NasApiError } from '../errors.js'
import { enumerateFolders } from '../folderEnumeration.js'
import { mapFolderList } from '../mapping/folders.js'
import { intQuery, requireSession, spaceOf, withSharedGrace } from './shared.js'

/**
 * GET /api/folders?space=&parent= (PRD §8.3) — Browse.Folder list of one
 * parent (0 = virtual root). Malformed parent → 400 without a NAS call;
 * a nonexistent parent (NAS 642) → mapped 404.
 */

export default async function folderRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/folders', async (request) => {
    const session = requireSession(app, request)
    const query = request.query as Record<string, unknown>
    const space = spaceOf(query)
    const parent = intQuery(query, 'parent') ?? 0

    return withSharedGrace(space, () => [], async () => {
      try {
        const data = await enumerateFolders(app.dsm, session, space, parent, request.workSignal)
        return mapFolderList(data, parent)
      } catch (err) {
        if (err instanceof NasApiError && err.dsmCode === 642) {
          throw new GatewayError(404, '文件夹不存在')
        }
        throw err
      }
    })
  })
}
