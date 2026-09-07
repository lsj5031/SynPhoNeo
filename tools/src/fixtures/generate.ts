/**
 * Fixture generator CLI — renders the deterministic plan (plan.ts) into JPEGs
 * (ImageMagick + spliced EXIF) and MP4s (ffmpeg).
 *
 *   node dist/fixtures/generate.js [--out <dir>] [--seed 42] [--jobs 8]
 *                                  [--photos-only] [--videos-only]
 *
 * Deterministic: same seed → same plan, same bytes (magick gets an explicit
 * per-file `-seed`; ffmpeg gets an explicit creation_time and a deterministic
 * test pattern). Re-runs skip files that already exist (atomic tmp+rename
 * writes, so any existing file is complete).
 */

import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, utimesSync, writeFileSync, renameSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

import { buildExifApp1, formatExifDateTime, readExifTags, spliceExifIntoJpeg } from './exif.js'
import {
  CAMERAS,
  IMAGE_QUALITY,
  LIVE_MOV_DURATION_SEC,
  LIVE_PAIR_YEARS,
  SEED_DEFAULT,
  SIZE_BAND,
  YEARS,
  YEAR_PHOTO_COUNTS,
  YEAR_VIDEO_COUNTS,
  buildLibraryPlan,
  dateToEpochSeconds,
  type LibraryPlan,
  type PhotoFile,
} from './plan.js'

const execFileAsync = promisify(execFile)

const SHAPE_COLORS = ['#cc5544', '#eecc33', '#228844', '#eeeedd', '#4422aa', '#2266aa', '#aa4422']

interface CliArgs {
  out: string
  seed: number
  jobs: number
  photosOnly: boolean
  videosOnly: boolean
}

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = { out: defaultOutDir(), seed: SEED_DEFAULT, jobs: 8, photosOnly: false, videosOnly: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!
    if (a === '--out') args.out = requireArg(argv, ++i, a)
    else if (a === '--seed') args.seed = Number(requireArg(argv, ++i, a))
    else if (a === '--jobs') args.jobs = Number(requireArg(argv, ++i, a))
    else if (a === '--photos-only') args.photosOnly = true
    else if (a === '--videos-only') args.videosOnly = true
    else throw new Error(`unknown option: ${a}`)
  }
  if (!Number.isInteger(args.seed) || args.seed < 0) throw new Error('--seed must be a non-negative integer')
  if (!Number.isInteger(args.jobs) || args.jobs < 1 || args.jobs > 16) throw new Error('--jobs must be 1..16')
  if (args.photosOnly && args.videosOnly) throw new Error('--photos-only and --videos-only are mutually exclusive')
  return args
}

function requireArg(argv: string[], i: number, opt: string): string {
  const v = argv[i]
  if (!v) throw new Error(`missing value for ${opt}`)
  return v
}

function defaultOutDir(): string {
  // <repo>/.fixtures/library — gitignored runtime data.
  return join(import.meta.dirname, '..', '..', '..', '.fixtures', 'library')
}

/** mulberry32 (same PRNG as plan.ts). */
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

/** Per-file renderer seed: deterministic function of (seed, filename). */
function fileSeed(seed: number, name: string): number {
  const hash = createHash('sha256').update(`${seed}:${name}`).digest()
  return hash.readUInt32LE(0)
}

function magickShapeArgs(photo: PhotoFile, rng: () => number): string[] {
  const args: string[] = []
  for (let i = 0; i < photo.shapeCount; i++) {
    const x1 = Math.floor(rng() * 600)
    const y1 = Math.floor(rng() * 440)
    const w = 20 + Math.floor(rng() * 100)
    const h = 20 + Math.floor(rng() * 100)
    const color = SHAPE_COLORS[Math.floor(rng() * SHAPE_COLORS.length)]!
    args.push('-fill', color, '-draw')
    if (rng() < 0.3) {
      const r = 10 + Math.floor(rng() * 60)
      args.push(`circle ${x1},${y1} ${x1 + r},${y1}`)
    } else {
      args.push(`rectangle ${x1},${y1} ${x1 + w},${y1 + h}`)
    }
  }
  return args
}

function renderPhotoArgs(target: string, photo: PhotoFile, seed: number, noiseAttenuate: number): string[] {
  const rng = makeRng(seed)
  return [
    '-size', '640x480',
    `xc:${photo.baseColor}`,
    '-seed', String(seed % 2147483647), // magick's noise PRNG — deterministic per file
    '-strokewidth', '0',
    ...magickShapeArgs(photo, rng),
    '-attenuate', String(noiseAttenuate),
    '+noise', 'Gaussian',
    '-quality', String(IMAGE_QUALITY),
    target,
  ]
}

function spliceExif(
  file: string,
  photo: { date: PhotoFile['date']; cameraIndex: number },
): void {
  const camera = CAMERAS[photo.cameraIndex]!
  const app1 = buildExifApp1({
    make: camera.make,
    model: camera.model,
    lensModel: camera.lens ?? undefined,
    dateTimeOriginal: formatExifDateTime(photo.date),
  })
  const jpeg = readFileSync(file)
  const out = spliceExifIntoJpeg(jpeg, app1)
  // Self-check before writing: the tags must round-trip.
  const tags = readExifTags(out)
  if (tags.get(0x010f) !== camera.make || tags.get(0x9003) !== formatExifDateTime(photo.date)) {
    throw new Error(`EXIF self-check failed for ${file}`)
  }
  const tmp = `${file}.exif-tmp`
  writeFileSync(tmp, out)
  renameSync(tmp, file)
}

async function spawnOk(cmd: string, args: string[]): Promise<void> {
  try {
    await execFileAsync(cmd, args, { timeout: 120_000, maxBuffer: 8 * 1024 * 1024 })
  } catch (err) {
    const detail = err instanceof Error ? err.message.split('\n').slice(-4).join('\n') : String(err)
    throw new Error(`${cmd} failed: ${detail}`)
  }
}

interface RenderResult {
  name: string
  bytes: number
  retried: boolean
  outOfBand: boolean
}

async function renderPhoto(outDir: string, photo: PhotoFile, seed: number): Promise<RenderResult> {
  const file = join(outDir, photo.folder, photo.filename)
  if (existsSync(file) && statSync(file).size > 0) return { name: photo.filename, bytes: statSync(file).size, retried: false, outOfBand: false }

  mkdirSync(join(outDir, photo.folder), { recursive: true })
  let attenuate = photo.noiseAttenuate
  let retried = false
  let outOfBand = false
  const fSeed = fileSeed(seed, photo.filename)
  const tmp = join(tmpdir(), `synphoneo-gen-${process.pid}-${fSeed.toString(16)}.jpg`)

  // Render; if the size misses the normative band, adjust the noise once
  // (deterministically, as a pure function of the measured size).
  for (let attempt = 0; attempt < 2; attempt++) {
    await spawnOk('magick', renderPhotoArgs(tmp, photo, fSeed, attenuate))
    const sizeKB = statSync(tmp).size / 1024
    if (sizeKB >= SIZE_BAND.minKB && sizeKB <= SIZE_BAND.maxKB) {
      outOfBand = false
      break
    }
    outOfBand = true
    if (attempt === 1) break // keep the out-of-band file, flagged in the summary
    attenuate = sizeKB < SIZE_BAND.minKB ? attenuate + 0.15 : attenuate - 0.1
    retried = true
  }

  spliceExif(tmp, photo)
  const bytes = statSync(tmp).size
  const epoch = dateToEpochSeconds(photo.date)
  renameSync(tmp, file)
  utimesSync(file, epoch, epoch)
  return { name: photo.filename, bytes, retried, outOfBand }
}

async function renderVideo(outDir: string, item: { folder: string; filename: string; date: PhotoFile['date']; durationSec: number }): Promise<void> {
  const file = join(outDir, item.folder, item.filename)
  if (existsSync(file) && statSync(file).size > 0) return
  mkdirSync(join(outDir, item.folder), { recursive: true })
  const iso = new Date(dateToEpochSeconds(item.date) * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z')
  const tmp = `${file}.ffmpeg-tmp`
  await spawnOk('ffmpeg', [
    '-y', '-loglevel', 'error',
    '-f', 'lavfi', '-i', `testsrc=size=640x480:rate=30:duration=${item.durationSec}`,
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'veryfast', '-crf', '28',
    '-metadata', `creation_time=${iso}`,
    '-movflags', '+faststart',
    // The tmp suffix hides the extension from the muxer — force the format.
    '-f', 'mp4',
    tmp,
  ])
  const epoch = dateToEpochSeconds(item.date)
  renameSync(tmp, file)
  utimesSync(file, epoch, epoch)
}

/** Bounded-concurrency worker pool. */
async function runPool<T>(items: T[], jobs: number, worker: (item: T) => Promise<void>, progressEvery: number): Promise<void> {
  let next = 0
  let done = 0
  const runWorker = async (): Promise<void> => {
    for (;;) {
      const i = next++
      if (i >= items.length) return
      await worker(items[i]!)
      done++
      if (done % progressEvery === 0) console.log(`  … ${done}/${items.length}`)
    }
  }
  await Promise.all(Array.from({ length: Math.min(jobs, items.length) }, runWorker))
}

function writeManifest(outDir: string, plan: LibraryPlan, args: CliArgs): void {
  writeFileSync(
    join(outDir, 'manifest.json'),
    JSON.stringify(
      {
        seed: plan.seed,
        photos: plan.photos.length,
        videos: plan.videos.length,
        livePairs: plan.livePairs.length,
        totalFiles: plan.totalFiles,
        filesPerYear: plan.filesPerYear,
        years: YEARS,
        yearPhotoCounts: YEAR_PHOTO_COUNTS,
        yearVideoCounts: YEAR_VIDEO_COUNTS,
        livePairYears: LIVE_PAIR_YEARS,
        scope: args.photosOnly ? 'photos' : args.videosOnly ? 'videos' : 'all',
      },
      null,
      2,
    ),
  )
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2))
  const plan = buildLibraryPlan(args.seed)
  mkdirSync(args.out, { recursive: true })
  console.log(`plan: ${plan.photos.length} photos + ${plan.videos.length} videos + ${plan.livePairs.length} live pairs = ${plan.totalFiles} files (seed ${plan.seed})`)
  console.log(`out: ${args.out}`)

  let minKB = Number.POSITIVE_INFINITY
  let maxKB = 0
  let retried = 0
  let outOfBand = 0

  if (!args.videosOnly) {
    console.log('rendering photos (magick)…')
    await runPool(plan.photos, args.jobs, async (photo) => {
      const r = await renderPhoto(args.out, photo, args.seed)
      const kb = r.bytes / 1024
      minKB = Math.min(minKB, kb)
      maxKB = Math.max(maxKB, kb)
      if (r.retried) retried++
      if (r.outOfBand) outOfBand++
    }, 1000)
  }

  if (!args.photosOnly) {
    const videoItems = [
      ...plan.videos.map((v) => ({ folder: v.folder, filename: v.filename, date: v.date, durationSec: v.durationSec })),
      ...plan.livePairs.map((lp) => ({
        folder: lp.folder,
        filename: `${lp.basename}.mov`,
        date: lp.date,
        durationSec: LIVE_MOV_DURATION_SEC,
      })),
    ]
    console.log('rendering videos (ffmpeg)…')
    await runPool(videoItems, Math.min(args.jobs, 4), (v) => renderVideo(args.out, v), 10)
  }

  // Live-pair JPEGs are photos too — render them with the photo pipeline.
  if (!args.videosOnly) {
    const livePhotos: PhotoFile[] = plan.livePairs.map((lp) => ({
      kind: 'photo',
      folder: lp.folder,
      filename: `${lp.basename}.jpg`,
      date: lp.date,
      cameraIndex: lp.cameraIndex,
      shapeCount: 40,
      noiseAttenuate: 0.3,
      baseColor: '#3377aa',
    }))
    console.log('rendering live-pair JPEGs…')
    await runPool(livePhotos, 2, async (photo) => {
      await renderPhoto(args.out, photo, args.seed)
    }, 1)
  }

  writeManifest(args.out, plan, args)

  const onDisk = readdirSync(args.out).length
  console.log(`done: ${plan.totalFiles} files, ${onDisk} year folders`)
  if (!args.videosOnly) {
    console.log(`photo size band: min ${minKB.toFixed(1)} KB · max ${maxKB.toFixed(1)} KB (target ${SIZE_BAND.minKB}–${SIZE_BAND.maxKB} KB)`)
    console.log(`size retries: ${retried}, still out of band: ${outOfBand}`)
  }
  if (outOfBand > 0) console.warn(`WARNING: ${outOfBand} photos remain outside the ${SIZE_BAND.minKB}–${SIZE_BAND.maxKB} KB band`)
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
