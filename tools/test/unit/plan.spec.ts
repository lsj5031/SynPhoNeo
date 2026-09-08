import { describe, expect, it } from 'vitest'
import {
  CAMERAS,
  KEYWORD_FILES_PER_YEAR,
  LIVE_PAIR_YEARS,
  YEARS,
  YEAR_PHOTO_COUNTS,
  YEAR_VIDEO_COUNTS,
  buildLibraryPlan,
  photoFolder,
} from '../../src/fixtures/plan.js'

const expectedPhotoTotal = Object.values(YEAR_PHOTO_COUNTS).reduce((a, b) => a + b, 0)
const expectedVideoTotal = Object.values(YEAR_VIDEO_COUNTS).reduce((a, b) => a + b, 0)

describe('buildLibraryPlan (seed 42)', () => {
  const plan = buildLibraryPlan(42)

  it('matches the normative year distribution exactly', () => {
    for (const year of YEARS) {
      const photos = plan.photos.filter((p) => p.date.year === year).length
      expect(photos).toBe(YEAR_PHOTO_COUNTS[year])
    }
    expect(plan.photos.length).toBe(expectedPhotoTotal)
    expect(expectedPhotoTotal).toBe(20000)
  })

  it('has 60 videos spread 2018–2026 and 3 live pairs', () => {
    expect(plan.videos.length).toBe(60)
    expect(expectedVideoTotal).toBe(60)
    for (const video of plan.videos) {
      expect(video.date.year).toBeGreaterThanOrEqual(2018)
      expect(video.date.year).toBeLessThanOrEqual(2026)
    }
    expect(plan.livePairs.length).toBe(3)
    expect(plan.livePairs.map((lp) => lp.date.year)).toEqual([...LIVE_PAIR_YEARS])
  })

  it('totals 20,066 files = 20,066 NAS items (D29 — live pairs do not merge)', () => {
    expect(plan.totalFiles).toBe(20066)
    // D29 (PRD §13): the "count once" expectation (20,063) was disproven on
    // the real build — the synthetic MOVs lack Apple live-pairing metadata,
    // so the Photos index serves every pair as separate photo + video rows.
    expect(plan.photos.length + plan.videos.length + plan.livePairs.length * 2).toBe(20066)
  })

  it('is deterministic — two runs produce identical plans', () => {
    const again = buildLibraryPlan(42)
    expect(again).toEqual(plan)
  })

  it('uses exactly the 5 spec cameras, Pixel 5 without a lens', () => {
    const used = new Set(plan.photos.map((p) => p.cameraIndex))
    expect(used.size).toBe(CAMERAS.length)
    const pixel = CAMERAS.findIndex((c) => c.model === 'Pixel 5')
    expect(CAMERAS[pixel]!.lens).toBeNull()
    expect(CAMERAS.filter((c) => c.lens !== null).length).toBe(4)
  })

  it('names exactly 4 synphoneo_* files per year (40 total), spread across years', () => {
    for (const year of YEARS) {
      const kw = plan.photos.filter((p) => p.date.year === year && p.filename.startsWith('synphoneo_'))
      expect(kw.length).toBe(KEYWORD_FILES_PER_YEAR)
    }
    expect(plan.photos.filter((p) => p.filename.startsWith('synphoneo_')).length).toBe(40)
  })

  it('keeps filenames unique within every folder and folders in /Photo/YYYY/MM shape', () => {
    const seen = new Set<string>()
    const entries: Array<{ folder: string; filename: string; date: { year: number; month: number; day: number; hour: number; minute: number; second: number } }> = [
      ...plan.photos.map((p) => ({ folder: p.folder, filename: p.filename, date: p.date })),
      ...plan.videos.map((v) => ({ folder: v.folder, filename: v.filename, date: v.date })),
    ]
    for (const p of entries) {
      const key = `${p.folder}/${p.filename}`
      expect(seen.has(key)).toBe(false)
      seen.add(key)
      expect(p.folder).toMatch(/^\/Photo\/\d{4}\/\d{2}$/)
      expect(photoFolder(p.date)).toBe(p.folder)
    }
  })

  it('restricts 2026 to Jan–Aug and every date is valid', () => {
    for (const p of plan.photos) {
      if (p.date.year === 2026) expect(p.date.month).toBeLessThanOrEqual(8)
      expect(p.date.day).toBeLessThanOrEqual(28)
      expect(p.date.second).toBeLessThanOrEqual(59)
    }
    for (const v of plan.videos) {
      if (v.date.year === 2026) expect(v.date.month).toBeLessThanOrEqual(8)
    }
  })

  it('makes 2018 deliberately solid (no shapes) with in-band noise', () => {
    const solid = plan.photos.filter((p) => p.date.year === 2018)
    expect(solid.length).toBeGreaterThan(0)
    for (const p of solid) {
      expect(p.shapeCount).toBe(0)
      expect(p.noiseAttenuate).toBeGreaterThanOrEqual(0.3)
    }
    const shaped = plan.photos.filter((p) => p.date.year !== 2018)
    for (const p of shaped) expect(p.shapeCount).toBeGreaterThanOrEqual(30)
  })

  it('gives live pairs identical basenames and per-year file counts including both halves', () => {
    for (const lp of plan.livePairs) {
      // The uploader derives `basename.jpg` + `basename.mov` — dates are shared.
      expect(lp.basename).toMatch(/^LIVE_\d{8}_\d{6}$/)
    }
    for (const year of YEARS) {
      const photos = plan.photos.filter((p) => p.date.year === year).length
      const videos = plan.videos.filter((v) => v.date.year === year).length
      const pairs = plan.livePairs.filter((lp) => lp.date.year === year).length
      expect(plan.filesPerYear[year]).toBe(photos + videos + pairs * 2)
    }
  })
})
