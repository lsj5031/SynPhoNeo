/**
 * File Station uploader CLI — seeds the synthetic library into the test home.
 *
 *   node dist/upload/uploader.js [--out <dir>] [--execute] [--concurrency 3]
 *                                [--limit N] [--ledger <file>] [--seed 42]
 *
 * Defaults to DRY-RUN (prints the plan, writes nothing to the NAS);
 * `--execute` performs the real upload.
 *
 * Guarantees:
 *  - every remote path is COMPUTED from the plan (never user-supplied) and
 *    passes assertTestHomePath — uploads can only ever land in /home/Photos/…
 *  - resumable: a JSON ledger records completed files; re-runs skip them
 *  - low concurrency (3) + bounded retries with backoff; 119 triggers exactly
 *    one re-login per task
 *  - only ever calls SYNO.FileStation.Upload — no other NAS write API
 */

import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { loadNasConfig } from '../config.js'
import { NasClient, NasError } from '../nasClient.js'
import { SEED_DEFAULT, YEARS, buildLibraryPlan } from '../fixtures/plan.js'
import { Ledger, buildTasks, type UploadTask } from './tasks.js'

function defaultOutDir(): string {
  // <repo>/.fixtures/library — gitignored runtime data.
  return join(import.meta.dirname, '..', '..', '..', '.fixtures', 'library')
}

interface CliArgs {
  out: string
  execute: boolean
  concurrency: number
  limit: number | null
  ledger: string
  seed: number
}

function requireArg(argv: string[], i: number, opt: string): string {
  const v = argv[i]
  if (!v) throw new Error(`missing value for ${opt}`)
  return v
}

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = {
    out: defaultOutDir(),
    execute: false,
    concurrency: 3,
    limit: null,
    ledger: join(defaultOutDir(), '..', 'upload-ledger.json'),
    seed: SEED_DEFAULT,
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!
    if (a === '--out') args.out = requireArg(argv, ++i, a)
    else if (a === '--execute') args.execute = true
    else if (a === '--concurrency') args.concurrency = Number(requireArg(argv, ++i, a))
    else if (a === '--limit') args.limit = Number(requireArg(argv, ++i, a))
    else if (a === '--ledger') args.ledger = requireArg(argv, ++i, a)
    else if (a === '--seed') args.seed = Number(requireArg(argv, ++i, a))
    else throw new Error(`unknown option: ${a}`)
  }
  if (!Number.isInteger(args.concurrency) || args.concurrency < 1 || args.concurrency > 8) {
    throw new Error('--concurrency must be 1..8 (NAS discipline: stay low)')
  }
  if (args.limit !== null && (!Number.isInteger(args.limit) || args.limit < 1)) {
    throw new Error('--limit must be a positive integer')
  }
  return args
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function uploadWithRetries(client: NasClient, task: UploadTask, maxRetries: number): Promise<void> {
  const bytes = readFileSync(task.localPath)
  let reloginDone = false
  let attempt = 0
  for (;;) {
    try {
      await client.uploadFile(task.dir, task.filename, bytes, task.mtimeSec)
      return
    } catch (err) {
      if (err instanceof NasError && err.code === 119 && !reloginDone) {
        reloginDone = true
        await client.login() // session expired — refresh exactly once
        continue // does not consume a retry
      }
      if (attempt >= maxRetries) throw err
      attempt++
      const transient = !(err instanceof NasError) || [108, 109, 110, 111].includes(err.code)
      if (!transient) throw err
      await sleep(2000 * attempt)
    }
  }
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2))
  const tasks = buildTasks(args.out, args.seed)
  const limited = args.limit ? tasks.slice(0, args.limit) : tasks
  const totalBytes = limited.reduce((n, t) => n + (existsSync(t.localPath) ? statSync(t.localPath).size : 0), 0)

  console.log(`plan: ${tasks.length} files → ${limited.length}${args.limit ? ' (limit)' : ''} to upload`)
  console.log(`bytes: ${(totalBytes / 1024 / 1024).toFixed(1)} MB · concurrency ${args.concurrency} · ${args.execute ? 'EXECUTE' : 'DRY-RUN'}`)
  const sample = limited[0]
  if (sample) console.log(`sample: ${sample.dir}/${sample.filename}`)

  const plan = buildLibraryPlan(args.seed)
  console.log('planned files per year:', YEARS.map((y) => `${y}:${plan.filesPerYear[y]}`).join(' '))

  if (!args.execute) {
    console.log('dry-run: no NAS calls made. Re-run with --execute to upload.')
    return
  }

  const missing = limited.filter((t) => !existsSync(t.localPath) || statSync(t.localPath).size === 0)
  if (missing.length > 0) {
    throw new Error(`${missing.length} local files missing — run the generator first (e.g. ${missing[0]!.localPath})`)
  }

  const ledger = Ledger.load(args.ledger)
  const pending = limited.filter((t) => !ledger.isDone(`${t.dir}/${t.filename}`))
  console.log(`ledger: ${ledger.size} done, ${pending.length} pending`)

  const config = loadNasConfig()
  const client = new NasClient(config)
  await client.login()
  console.log('logged in (secrets never printed)')

  let uploaded = 0
  const failures: Array<{ task: UploadTask; error: string }> = []
  let next = 0

  const worker = async (): Promise<void> => {
    for (;;) {
      const i = next++
      if (i >= pending.length) return
      const task = pending[i]!
      const key = `${task.dir}/${task.filename}`
      try {
        await uploadWithRetries(client, task, 3)
        ledger.mark(key, statSync(task.localPath).size)
        uploaded++
        if (uploaded % 250 === 0) {
          ledger.flush()
          console.log(`  … ${uploaded}/${pending.length} uploaded this run`)
        }
      } catch (err) {
        failures.push({ task, error: err instanceof Error ? err.message : String(err) })
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(args.concurrency, pending.length) }, worker))
  ledger.flush()

  console.log(`uploaded: ${uploaded} · failed: ${failures.length}`)
  if (failures.length > 0) {
    for (const f of failures.slice(0, 10)) console.error(`FAILED ${f.task.dir}/${f.task.filename}: ${f.error}`)
    if (failures.length > 10) console.error(`… and ${failures.length - 10} more`)
    console.error('Re-run with --execute to resume (ledger skips completed files).')
    process.exitCode = 1
  }

  await client.logout()
  console.log('logged out')
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
