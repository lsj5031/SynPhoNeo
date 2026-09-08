/**
 * Deterministic synthetic-library plan (architecture.md §6 — normative).
 *
 * A single seeded RNG stream decides every property of every file, so a
 * re-run with the same seed reproduces the exact same plan (and, because the
 * renderers are deterministic too, the exact same bytes). The plan contains
 * ONLY photo/video metadata — no NAS paths beyond `/Photo/YYYY/MM` folder
 * components (local library layout; the remote root is the uploader's D18
 * `/home/Photos` mount) and no credentials.
 *
 * Item accounting (architecture §6 + feature contract):
 *   20,000 photos + 60 videos + 3 live pairs = 20,066 NAS items.
 *   On disk that is also 20,066 FILES (each live pair is a JPEG + a
 *   same-basename MOV; per PRD D29 this DSM build NEVER merges the synthetic
 *   pairs — the MOVs lack Apple live-pairing metadata — so Photos serves
 *   every pair as separate photo + video rows, zero type:'live').
 */

export const SEED_DEFAULT = 42

/** Photos per year — the EXACT distribution from architecture §6. */
export const YEAR_PHOTO_COUNTS: Readonly<Record<number, number>> = {
  2017: 300,
  2018: 3000,
  2019: 900,
  2020: 1200,
  2021: 1500,
  2022: 2000,
  2023: 4000,
  2024: 3000,
  2025: 2500,
  2026: 1600,
}

/** Standalone 10 s videos per year (2018–2026, sums to 60). */
export const YEAR_VIDEO_COUNTS: Readonly<Record<number, number>> = {
  2018: 7,
  2019: 6,
  2020: 6,
  2021: 7,
  2022: 6,
  2023: 8,
  2024: 7,
  2025: 7,
  2026: 6,
}

export const YEARS = Object.keys(YEAR_PHOTO_COUNTS).map(Number)
/** 2026 is the current year — fixtures only exist through August (§6 "Jan–Aug"). */
export const CURRENT_YEAR_MONTH_CAP = 8

export interface CameraSpec {
  make: string
  model: string
  /** LensModel EXIF value — `null` = tag omitted entirely (Google Pixel 5). */
  lens: string | null
}

export const CAMERAS: readonly CameraSpec[] = [
  { make: 'SONY', model: 'ILCE-7M4', lens: 'FE 35mm F1.4 GM' },
  { make: 'NIKON CORPORATION', model: 'NIKON D5500', lens: 'AF-S DX 18-140mm' },
  { make: 'Canon', model: 'Canon EOS R6', lens: 'RF 24-70mm' },
  { make: 'Google', model: 'Pixel 5', lens: null },
  { make: 'FUJIFILM', model: 'X-T5', lens: 'XF 23mm' },
]

/** Keyword-search E2E: exactly 4 `synphoneo_*` files per year (10 years → 40). */
export const KEYWORD_FILES_PER_YEAR = 4

/** One live pair in each of these years (JPEG + same-basename MOV). */
export const LIVE_PAIR_YEARS: readonly number[] = [2024, 2025, 2026]

export const VIDEO_DURATION_SEC = 10
export const LIVE_MOV_DURATION_SEC = 3

export interface DateParts {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
}

export interface PhotoFile {
  kind: 'photo'
  /** `/Photo/2023/05` — the folder layout inside the NAS test home AND the local library (the remote `/home/Photos` mount is added by the uploader, D18). */
  folder: string
  filename: string
  date: DateParts
  cameraIndex: number
  /** Rectangle/circle shapes to draw; 0 = deliberately solid (2018 axis-jump target). */
  shapeCount: number
  /** Gaussian noise attenuation driving JPEG size into the 30–80 KB band. */
  noiseAttenuate: number
  baseColor: string
}

export interface VideoFile {
  kind: 'video'
  folder: string
  filename: string
  date: DateParts
  durationSec: number
}

export interface LivePair {
  kind: 'live-pair'
  folder: string
  /** Shared basename WITHOUT extension — Synology pairs `X.jpg` + `X.mov`. */
  basename: string
  date: DateParts
  cameraIndex: number
}

export interface LibraryPlan {
  seed: number
  photos: PhotoFile[]
  videos: VideoFile[]
  livePairs: LivePair[]
  /** Files per year as File Station sees them (photos + videos + 2 per live pair). */
  filesPerYear: Readonly<Record<number, number>>
  totalFiles: number
}

export const IMAGE_QUALITY = 85
export const SIZE_BAND = { minKB: 30, maxKB: 80 } as const

const PALETTE = ['#3377aa', '#aa3344', '#cc8822', '#228844', '#6644aa', '#aa8866', '#447788', '#995577']

/** mulberry32 — tiny, fast, fully deterministic PRNG. */
function makeRng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function p2(n: number): string {
  return String(n).padStart(2, '0')
}

/** `/Photo/2023/05` folder components from date parts. */
export function photoFolder(date: DateParts): string {
  return `/Photo/${date.year}/${p2(date.month)}`
}

export function photoFilename(date: DateParts, prefix: 'IMG' | 'synphoneo'): string {
  return `${prefix}_${date.year}${p2(date.month)}${p2(date.day)}_${p2(date.hour)}${p2(date.minute)}${p2(date.second)}.jpg`
}

export function videoFilename(date: DateParts): string {
  return `VID_${date.year}${p2(date.month)}${p2(date.day)}_${p2(date.hour)}${p2(date.minute)}${p2(date.second)}.mp4`
}

export function liveBasename(date: DateParts): string {
  return `LIVE_${date.year}${p2(date.month)}${p2(date.day)}_${p2(date.hour)}${p2(date.minute)}${p2(date.second)}`
}

/** Epoch seconds for mtime (mission time convention: local time encoded as UTC). */
export function dateToEpochSeconds(date: DateParts): number {
  return Math.floor(Date.UTC(date.year, date.month - 1, date.day, date.hour, date.minute, date.second) / 1000)
}

/**
 * Builds the whole library plan. Every draw comes from one seeded RNG stream
 * in a fixed order → identical output for identical seeds.
 */
export function buildLibraryPlan(seed: number = SEED_DEFAULT): LibraryPlan {
  const rng = makeRng(seed)
  const pick = <T>(arr: readonly T[]): T => arr[Math.floor(rng() * arr.length)]!
  const intBetween = (lo: number, hi: number) => lo + Math.floor(rng() * (hi - lo + 1))

  const usedTimeSlots = new Map<string, Set<string>>()
  const isSlotFree = (folder: string, date: DateParts): boolean => {
    const key = `${p2(date.hour)}${p2(date.minute)}${p2(date.second)}`
    return !(usedTimeSlots.get(folder)?.has(key) ?? false)
  }
  const claimSlot = (folder: string, date: DateParts): void => {
    const key = `${p2(date.hour)}${p2(date.minute)}${p2(date.second)}`
    const set = usedTimeSlots.get(folder) ?? new Set<string>()
    set.add(key)
    usedTimeSlots.set(folder, set)
  }
  /** Draws a unique-within-folder date (seconds bumped until the slot is free). */
  const drawDate = (year: number, monthCap = 12): DateParts => {
    const month = intBetween(1, monthCap)
    const date: DateParts = {
      year,
      month,
      day: intBetween(1, 28),
      hour: intBetween(0, 23),
      minute: intBetween(0, 59),
      second: intBetween(0, 59),
    }
    const folder = photoFolder(date)
    while (!isSlotFree(folder, date)) {
      date.second = (date.second + 1) % 60
      if (date.second === 0) {
        date.minute = (date.minute + 1) % 60
        if (date.minute === 0) date.hour = (date.hour + 1) % 24
      }
    }
    claimSlot(folder, date)
    return date
  }

  const photos: PhotoFile[] = []
  const keywordIndicesByYear = new Map<number, Set<number>>()
  for (const year of YEARS) {
    const count = YEAR_PHOTO_COUNTS[year]!
    const kw = new Set<number>()
    for (let k = 0; k < KEYWORD_FILES_PER_YEAR; k++) {
      kw.add(Math.floor((count * k) / KEYWORD_FILES_PER_YEAR))
    }
    keywordIndicesByYear.set(year, kw)

    for (let i = 0; i < count; i++) {
      const date = drawDate(year, year === 2026 ? CURRENT_YEAR_MONTH_CAP : 12)
      const prefix = kw.has(i) ? 'synphoneo' : 'IMG'
      // 2018 stays deliberately solid (axis-jump target): no shapes at all.
      const shapeCount = year === 2018 ? 0 : intBetween(30, 79)
      // Shape-bearing images need less noise than bare solids to sit in band.
      const noiseAttenuate = shapeCount === 0 ? 0.35 + rng() * 0.2 : 0.25 + rng() * 0.2
      photos.push({
        kind: 'photo',
        folder: photoFolder(date),
        filename: photoFilename(date, prefix),
        date,
        cameraIndex: Math.floor(rng() * CAMERAS.length),
        shapeCount,
        noiseAttenuate: Math.round(noiseAttenuate * 100) / 100,
        baseColor: pick(PALETTE),
      })
    }
  }

  const videos: VideoFile[] = []
  for (const [yearStr, count] of Object.entries(YEAR_VIDEO_COUNTS)) {
    const year = Number(yearStr)
    for (let i = 0; i < count; i++) {
      const date = drawDate(year, year === 2026 ? CURRENT_YEAR_MONTH_CAP : 12)
      videos.push({
        kind: 'video',
        folder: photoFolder(date),
        filename: videoFilename(date),
        date,
        durationSec: VIDEO_DURATION_SEC,
      })
    }
  }

  const livePairs: LivePair[] = []
  for (const year of LIVE_PAIR_YEARS) {
    const date = drawDate(year, year === 2026 ? CURRENT_YEAR_MONTH_CAP : 12)
    livePairs.push({
      kind: 'live-pair',
      folder: photoFolder(date),
      basename: liveBasename(date),
      date,
      cameraIndex: 0, // Sony — live photos come from a mirrorless body
    })
  }

  const filesPerYear: Record<number, number> = {}
  for (const year of YEARS) filesPerYear[year] = 0
  for (const p of photos) filesPerYear[p.date.year]! += 1
  for (const v of videos) filesPerYear[v.date.year]! += 1
  for (const lp of livePairs) filesPerYear[lp.date.year]! += 2 // JPEG + MOV

  const totalFiles = photos.length + videos.length + livePairs.length * 2

  // Stable upload order: folder, then filename (grouped → fewer NAS folder
  // touches and readable logs).
  photos.sort((a, b) => a.folder.localeCompare(b.folder) || a.filename.localeCompare(b.filename))
  videos.sort((a, b) => a.folder.localeCompare(b.folder) || a.filename.localeCompare(b.filename))
  livePairs.sort((a, b) => a.folder.localeCompare(b.folder) || a.basename.localeCompare(b.basename))

  return { seed, photos, videos, livePairs, filesPerYear, totalFiles }
}
