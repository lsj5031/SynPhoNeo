/**
 * Post-seed verification — counts files per year via File Station listing
 * (read-only) and compares them against the plan's per-year file counts.
 *
 *   node dist/upload/verify.js [--seed 42]
 *
 * File Station counts FILES: 20,066 (photos + videos + both halves of each
 * live pair). Synology Photos serves 20,066 items too — per PRD D29 this DSM
 * build never merges the synthetic live pairs (no Apple pairing metadata),
 * so both numbers coincide and no type:'live' row exists. Both are reported.
 */

import { loadNasConfig } from '../config.js'
import { NasClient } from '../nasClient.js'
import { SEED_DEFAULT, YEARS, buildLibraryPlan } from '../fixtures/plan.js'

function requireArgValue(argv: string[], i: number, opt: string): string {
  const v = argv[i]
  if (!v) throw new Error(`missing value for ${opt}`)
  return v
}

async function countFolderFiles(client: NasClient, folderPath: string): Promise<number> {
  let count = 0
  let offset = 0
  const limit = 1000
  for (;;) {
    const { files } = await client.listFolder(folderPath, offset, limit)
    count += files.length
    if (files.length < limit) break
    offset += limit
    if (offset > 100_000) throw new Error(`listing ${folderPath} exceeded safety cap`)
  }
  return count
}

async function main(): Promise<void> {
  let seed = SEED_DEFAULT
  const argv = process.argv.slice(2)
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--seed') seed = Number(requireArgValue(argv, ++i, '--seed'))
    else throw new Error(`unknown option: ${argv[i]}`)
  }

  const plan = buildLibraryPlan(seed)
  const config = loadNasConfig()
  const client = new NasClient(config)
  await client.login()

  let grandTotal = 0
  const failures: string[] = []
  console.log('year  expected   found   (files per year via File Station)')
  for (const year of YEARS) {
    const months = new Set<string>()
    const items = [
      ...plan.photos.filter((p) => p.date.year === year).map((p) => p.date.month),
      ...plan.videos.filter((v) => v.date.year === year).map((v) => v.date.month),
      ...plan.livePairs.filter((lp) => lp.date.year === year).map((lp) => lp.date.month),
    ]
    for (const m of items) months.add(String(m).padStart(2, '0'))
    let found = 0
    for (const mm of [...months].sort()) {
      found += await countFolderFiles(client, `/home/Photos/${year}/${mm}`)
    }
    grandTotal += found
    const expected = plan.filesPerYear[year]!
    const ok = found === expected
    if (!ok) failures.push(`${year}: expected ${expected}, found ${found}`)
    console.log(`${year}  ${String(expected).padStart(8)}  ${String(found).padStart(6)}   ${ok ? 'OK' : 'MISMATCH'}`)
  }

  console.log(`total files: ${grandTotal} (plan: ${plan.totalFiles})`)
  console.log(`NAS item count: ${grandTotal - plan.livePairs.length} (each live pair = 1 Photos item)`)
  if (grandTotal !== plan.totalFiles) failures.push(`total: expected ${plan.totalFiles}, found ${grandTotal}`)

  await client.logout()

  if (failures.length > 0) {
    console.error(`VERIFY FAILED: ${failures.join(' · ')}`)
    process.exit(1)
  }
  console.log('VERIFY OK — per-year counts match the architecture §6 distribution.')
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
