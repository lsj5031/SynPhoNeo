import { WhitelistError } from '../errors.js'

/**
 * PRD §8.2 read-only whitelist — THE security boundary. Only these
 * api/method pairs ever reach the NAS; every write method (and any invented
 * one) is rejected at the DSM-client boundary with 403 semantics
 * (VAL-GW-007), before any transport byte is sent.
 */
const READ_METHODS: Readonly<Record<string, ReadonlySet<string>>> = {
  'SYNO.API.Auth': new Set(['login', 'logout']),
  'SYNO.API.Info': new Set(['query']),
  'SYNO.Foto.Browse.Item': new Set([
    'list',
    'list_with_filter',
    'count',
    'count_with_filter',
    'get',
    'get_exif',
    'list_basic_timeline_info',
    'list_basic_timeline_info_with_filter',
  ]),
  'SYNO.Foto.Browse.Timeline': new Set(['get', 'get_with_filter']),
  'SYNO.Foto.Browse.Folder': new Set(['list', 'get', 'count']),
  'SYNO.Foto.Browse.Album': new Set(['list']),
  'SYNO.Foto.Browse.Person': new Set(['list']),
  'SYNO.Foto.Search.Filter': new Set(['list']),
  'SYNO.Foto.Search.Search': new Set(['list_item', 'count_item']),
  'SYNO.Foto.Thumbnail': new Set(['get']),
  'SYNO.Foto.Download': new Set(['download']),
  'SYNO.Foto.Streaming': new Set(['streaming']),
  'SYNO.Foto.Browse.Diff': new Set(['get_version', 'get']),
}

const TEAM_PREFIX = 'SYNO.FotoTeam.'

/** Shared-space mirror APIs route onto the same read surface. */
export function canonicalApi(api: string): string {
  return api.startsWith(TEAM_PREFIX) ? `SYNO.Foto.${api.slice(TEAM_PREFIX.length)}` : api
}

export function isReadMethod(api: string, method: string): boolean {
  const methods = READ_METHODS[canonicalApi(api)]
  return methods !== undefined && methods.has(method)
}

export function assertReadMethod(api: string, method: string): void {
  if (!isReadMethod(api, method)) throw new WhitelistError(api, method)
}
