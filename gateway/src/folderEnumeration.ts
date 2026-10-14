import type { DsmClient } from './dsm/client.js'
import type { Space } from './dto.js'
import { NasBadResponseError } from './errors.js'
import type { ResolvedSession } from './sessions.js'
import { SharedFlight } from './sharedFlight.js'
import { API, apiFor } from './routes/shared.js'

// Pending work only; no completed folder results survive the flight.
const flights = new WeakMap<DsmClient, SharedFlight<{ list: unknown[] }>>()

export function enumerateFolders(
  dsm: DsmClient, session: ResolvedSession, space: Space, parent: number, signal: AbortSignal,
): Promise<{ list: unknown[] }> {
  let pending = flights.get(dsm)
  if (pending === undefined) {
    pending = new SharedFlight()
    flights.set(dsm, pending)
  }
  return pending.run(JSON.stringify([session.cacheNs, session.sid, space, parent]), async shared => {
    const list: unknown[] = []
    for (;;) {
      shared.throwIfAborted()
      // API_MAP §4.6 and folder-list fixtures: offset is required, data has
      // only list (no total); Folder count counts files, not child folders.
      const data = await dsm.call(apiFor(API.folder, space), 'list', {
        id: parent, offset: list.length, limit: 1000,
      }, { sid: session.sid, signal: shared }) as { list?: unknown } | null
      shared.throwIfAborted()
      if (!Array.isArray(data?.list)) throw new NasBadResponseError()
      // No probed Folder limit cap: even a short page may be capped. Advance
      // by raw rows (before DTO filtering) until an empty page proves EOF.
      if (data.list.length === 0) return { list }
      list.push(...data.list)
    }
  }, signal)
}
