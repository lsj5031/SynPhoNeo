import { readFileSync } from 'node:fs'

/** Explicit campaign inputs; historical fixture values are never inferred. */
export interface PerfConfig {
  webUrl: string
  gatewayUrl: string
  build: string
  hardware: string
  library: string
  gatewayCache: string
  width: number
  height: number
  activeView: 'timeline' | 'folder'
  fixtures: {
    totalCount: string
    dateCount: string
    cameraCount: string
    dateFrom: string
    dateTo: string
    camera: string
    axisYear: number
    middleYear: number
    recentYear: number
    reentryScrollTop: number
    initialIds: string[]
    dateIds: string[]
    cameraIds: string[]
    axisIds: string[]
    folderId?: number
  }
}

export function loadPerfConfig(path: string | undefined): PerfConfig {
  if (!path) throw new Error('provide --config <campaign.json> with production URLs, build, hardware, library, gatewayCache, viewport and fixtures')
  const c = JSON.parse(readFileSync(path, 'utf8')) as PerfConfig
  for (const key of ['webUrl', 'gatewayUrl', 'build', 'hardware', 'library', 'gatewayCache'] as const) {
    if (typeof c[key] !== 'string' || !c[key].trim()) throw new Error(`config.${key} is required`)
  }
  for (const key of ['webUrl', 'gatewayUrl'] as const) {
    const url = new URL(c[key])
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error(`invalid config.${key}`)
    c[key] = c[key].replace(/\/$/, '')
  }
  for (const key of ['width', 'height'] as const) {
    if (!Number.isInteger(c[key]) || c[key] <= 0) throw new Error(`invalid config.${key}`)
  }
  if (!['timeline', 'folder'].includes(c.activeView)) throw new Error('invalid config.activeView')
  if (!c.fixtures) throw new Error('config.fixtures is required')
  for (const key of ['totalCount', 'dateCount', 'cameraCount', 'dateFrom', 'dateTo', 'camera'] as const) {
    if (typeof c.fixtures[key] !== 'string' || !c.fixtures[key].trim()) throw new Error(`config.fixtures.${key} is required`)
  }
  for (const key of ['axisYear', 'middleYear', 'recentYear', 'reentryScrollTop'] as const) {
    if (!Number.isFinite(c.fixtures[key]) || c.fixtures[key] <= 0) throw new Error(`invalid config.fixtures.${key}`)
  }
  for (const key of ['initialIds', 'dateIds', 'cameraIds', 'axisIds'] as const) {
    const ids = c.fixtures[key]
    if (!Array.isArray(ids) || !ids.length || ids.some(id => typeof id !== 'string' || !id)) throw new Error(`invalid config.fixtures.${key}`)
  }
  if (c.activeView === 'folder' && (!Number.isInteger(c.fixtures.folderId) || c.fixtures.folderId! <= 0)) throw new Error('folder campaigns require config.fixtures.folderId')
  return c
}
