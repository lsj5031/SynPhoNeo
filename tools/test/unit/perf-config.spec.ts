import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { loadPerfConfig } from '../../src/perf/config.js'

const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })
function load(patch: Record<string, unknown> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'spn-perf-config-'))
  dirs.push(dir)
  const path = join(dir, 'campaign.json')
  writeFileSync(path, JSON.stringify({
    webUrl: 'https://photos.example/', gatewayUrl: 'https://photos.example/',
    build: 'review-build', hardware: 'test host', library: 'local fixture', gatewayCache: 'unknown',
    width: 1280, height: 720, activeView: 'timeline',
    fixtures: { totalCount: '约 20 项', dateCount: '约 10 项', cameraCount: '约 5 项',
      dateFrom: '2024-01-01', dateTo: '2024-12-31', camera: 'test camera',
      axisYear: 2020, middleYear: 2022, recentYear: 2024, reentryScrollTop: 400,
      initialIds: ['1'], dateIds: ['2'], cameraIds: ['3'], axisIds: ['4'] },
    ...patch,
  }))
  return loadPerfConfig(path)
}
describe('performance campaign inputs', () => {
  it('requires explicit campaign conditions instead of historical defaults', () => {
    expect(() => loadPerfConfig(undefined)).toThrow('--config')
    expect(load()).toMatchObject({ webUrl: 'https://photos.example', width: 1280, height: 720 })
  })
  it('rejects invalid surface URLs, viewport, missing identity, and folder selection', () => {
    expect(() => load({ webUrl: 'ftp://photos.example' })).toThrow('webUrl')
    expect(() => load({ webUrl: 'https://account:password@photos.example' })).toThrow('webUrl')
    expect(() => load({ width: 0 })).toThrow('width')
    expect(() => load({ build: '' })).toThrow('build')
    expect(() => load({ activeView: 'folder' })).toThrow('folderId')
    const f = load().fixtures
    expect(() => load({ fixtures: { ...f, initialIds: [] } })).toThrow('initialIds')
  })
})
