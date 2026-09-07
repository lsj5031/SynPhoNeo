import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildTasks, Ledger } from '../../src/upload/tasks.js'

describe('Ledger (resumable uploads)', () => {
  let dir: string
  let file: string

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'synphoneo-ledger-'))
    file = join(dir, 'ledger.json')
  })

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('starts empty, records completions, and resumes by skipping done keys', () => {
    let ledger = Ledger.load(file)
    expect(ledger.size).toBe(0)
    ledger.mark('/home/Photos/2023/05/a.jpg', 1234)
    ledger.mark('/home/Photos/2023/05/b.jpg', 4567)
    ledger.flush()

    ledger = Ledger.load(file)
    expect(ledger.size).toBe(2)
    expect(ledger.isDone('/home/Photos/2023/05/a.jpg')).toBe(true)
    expect(ledger.isDone('/home/Photos/2023/05/missing.jpg')).toBe(false)
  })

  it('treats a corrupt ledger as empty rather than crashing', () => {
    const corrupt = join(dir, 'corrupt.json')
    writeFileSync(corrupt, '{not json')
    const ledger = Ledger.load(corrupt)
    expect(ledger.size).toBe(0)
  })
})

describe('buildTasks (path confinement at task level)', () => {
  it('computes only /home/Photos/YYYY/MM remote dirs from the plan', () => {
    const tasks = buildTasks('/nonexistent-out', 42)
    expect(tasks.length).toBe(20066)
    const dirs = new Set(tasks.map((t) => t.dir))
    for (const dir of dirs) {
      expect(dir).toMatch(/^\/home\/Photos\/\d{4}\/\d{2}$/)
    }
    // Every filename is a plain basename — no traversal of any kind.
    for (const task of tasks) {
      expect(task.filename).not.toMatch(/[\\/]/)
      expect(task.filename).not.toContain('..')
    }
  })

  it('is deterministic (same seed → identical task list)', () => {
    expect(buildTasks('/x', 7)).toEqual(buildTasks('/x', 7))
  })
})
