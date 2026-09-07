/**
 * Pure upload-task logic (no CLI, no I/O beyond the ledger file) — imported
 * by the uploader CLI and unit tests.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { buildLibraryPlan, dateToEpochSeconds, type DateParts } from '../fixtures/plan.js'
import { assertTestHomePath, photoDir, photoRemotePath } from './paths.js'

export interface UploadTask {
  localPath: string
  dir: string
  filename: string
  mtimeSec: number
}

interface LedgerFile {
  done: Record<string, { bytes: number; at: string }>
}

/** Append-safe upload ledger: completed files are skipped on resume. */
export class Ledger {
  private readonly done = new Map<string, { bytes: number; at: string }>()
  constructor(private readonly file: string) {}

  static load(file: string): Ledger {
    const ledger = new Ledger(file)
    try {
      if (existsSync(file)) {
        const parsed = JSON.parse(readFileSync(file, 'utf8')) as LedgerFile
        for (const [key, value] of Object.entries(parsed.done ?? {})) ledger.done.set(key, value)
      }
    } catch {
      // Corrupt ledger → start fresh (uploads are overwrite-idempotent).
      ledger.done.clear()
    }
    return ledger
  }

  isDone(key: string): boolean {
    return this.done.has(key)
  }

  get size(): number {
    return this.done.size
  }

  mark(key: string, bytes: number): void {
    this.done.set(key, { bytes, at: new Date().toISOString() })
  }

  flush(): void {
    if (this.done.size === 0) return
    mkdirSync(dirname(this.file), { recursive: true })
    const payload: LedgerFile = { done: Object.fromEntries(this.done) }
    const tmp = `${this.file}.tmp`
    writeFileSync(tmp, JSON.stringify(payload))
    renameSync(tmp, this.file)
  }
}

/** Builds upload tasks from the plan; every remote path is confinement-checked here. */
export function buildTasks(outDir: string, seed: number): UploadTask[] {
  const plan = buildLibraryPlan(seed)
  const tasks: UploadTask[] = []
  const push = (folder: string, filename: string, date: DateParts): void => {
    // Remote root comes from photoDir() (D18: /home/Photos — the Photos-indexed
    // root), never from the plan's local `folder` layout.
    const dir = assertTestHomePath(photoDir(date.year, date.month))
    const remote = assertTestHomePath(photoRemotePath(date.year, date.month, filename))
    const remoteDir = remote.slice(0, remote.length - filename.length - 1)
    if (remoteDir !== dir) throw new Error(`path computation mismatch: ${dir} vs ${remoteDir}`)
    tasks.push({
      localPath: join(outDir, folder, filename),
      dir,
      filename,
      mtimeSec: dateToEpochSeconds(date),
    })
  }
  for (const p of plan.photos) push(p.folder, p.filename, p.date)
  for (const v of plan.videos) push(v.folder, v.filename, v.date)
  for (const lp of plan.livePairs) {
    push(lp.folder, `${lp.basename}.jpg`, lp.date)
    push(lp.folder, `${lp.basename}.mov`, lp.date)
  }
  return tasks
}
