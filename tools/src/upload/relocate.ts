/**
 * One-shot library relocation: /home/Photo → /home/Photos.
 *
 * Root cause (2026-09-08, user-identified): the seed went to /home/Photo, but
 * this DSM's Photos app indexes the test account's /home/Photos — so the
 * index legitimately stayed empty.
 *
 * Mechanism (live-verified on this DSM): SYNO.FileStation.CopyMove is NOT
 * usable by this (non-admin) account — `start` returns 400 for every
 * documented param shape, transport, and version, while Rename/Delete/List
 * with the identical encodings work. So the move is done as a RENAME DANCE,
 * which is actually safer (nothing is ever deleted):
 *
 *   1. rename the EMPTY Photos-app folder aside:  /home/Photos → /home/zz-photos-app-empty
 *   2. rename the seeded root into its place:     /home/Photo  → /home/Photos
 *
 * Both renames are instant same-parent operations; the end state is exactly
 * the sanctioned one (seed at /home/Photos, /home/Photo gone). Step 2 failure
 * triggers a rollback of step 1. The leftover empty zz-photos-app-empty
 * folder is app-created and left in place (reported, never deleted).
 *
 *   node dist/upload/relocate.js            # DRY-RUN: recon + plan only
 *   node dist/upload/relocate.js --execute
 *
 * Resumable/idempotent: every run re-lists the home and no-ops when the
 * relocation is already done. Never uploads anything.
 */

import { loadNasConfig } from '../config.js'
import { NasClient } from '../nasClient.js'
import { YEARS } from '../fixtures/plan.js'

const OLD_ROOT = '/home/Photo'
const NEW_ROOT = '/home/Photos'
const APP_FOLDER_AWAY = '/home/zz-photos-app-empty'
/** Everything the mission tooling ever created under /home/Photo. */
const KNOWN_ENTRIES = new Set<string>([...YEARS.map(String), 'zz-probe-empty', 'zz-probe-small'])

function names(entries: Array<{ name: string; path: string }>): string[] {
  return entries.map((e) => e.name).sort()
}

async function listNames(client: NasClient, folder: string): Promise<string[]> {
  const { files } = await client.listFolder(folder, 0, 1000)
  return names(files)
}

async function main(): Promise<void> {
  const execute = process.argv.slice(2).some((a) => a === '--execute')
  for (const a of process.argv.slice(2)) {
    if (a !== '--execute') throw new Error(`unknown option: ${a}`)
  }

  const config = loadNasConfig()
  const client = new NasClient(config)
  await client.login()
  console.log('logged in (secrets never printed)')

  try {
    // 1. Recon the home root.
    const homeEntries = await listNames(client, '/home')
    console.log(`/home entries: [${homeEntries.join(', ')}]`)

    if (!homeEntries.includes('Photo')) {
      const moved = homeEntries.includes('Photos') ? await listNames(client, NEW_ROOT) : []
      console.log(`${OLD_ROOT} not present — relocation already done. ${NEW_ROOT} entries (${moved.length}): [${moved.join(', ')}]`)
      if (homeEntries.includes('zz-photos-app-empty')) {
        console.log(`note: the empty Photos-app folder is parked at ${APP_FOLDER_AWAY} (app-created, left in place)`)
      }
      return
    }

    // 2. The old root must hold only known tool-created entries.
    const oldEntries = await listNames(client, OLD_ROOT)
    const unknown = oldEntries.filter((n) => !KNOWN_ENTRIES.has(n))
    if (unknown.length > 0) {
      throw new Error(`unexpected entries under ${OLD_ROOT} — refusing to move blindly: ${unknown.join(', ')}`)
    }
    console.log(`${OLD_ROOT} entries (${oldEntries.length}): [${oldEntries.join(', ')}]`)

    // 3. The new root must be EMPTY (Photos-app folder, never indexed anything).
    const newEntries = await listNames(client, NEW_ROOT)
    if (newEntries.length > 0) {
      throw new Error(`${NEW_ROOT} is not empty — aborting: ${newEntries.join(', ')}`)
    }

    // 4. Probe-image status report (the m0-probe-kit re-run needs this).
    if (oldEntries.includes('zz-probe-small')) {
      const small = await listNames(client, `${OLD_ROOT}/zz-probe-small`)
      console.log(
        `probe image location: ${small.map((f) => `${OLD_ROOT}/zz-probe-small/${f}`).join(', ') || '(zz-probe-small is empty)'}`,
      )
    } else {
      console.log('probe image: zz-probe-small NOT present under the old root (it was exact-path-deleted by the 2026-09-07 probe-run cleanup — the probe-kit re-run must re-create it)')
    }

    if (!execute) {
      console.log(`dry-run: would rename ${NEW_ROOT} → ${APP_FOLDER_AWAY} (empty app folder), then ${OLD_ROOT} → ${NEW_ROOT} (the seeded tree). Re-run with --execute.`)
      return
    }

    // 5. The dance.
    console.log(`step 1: renaming the empty Photos-app folder aside → ${APP_FOLDER_AWAY}`)
    await client.renamePath(NEW_ROOT, 'zz-photos-app-empty')
    if (!(await listNames(client, '/home')).includes('zz-photos-app-empty')) {
      throw new Error('step 1 rename did not land — aborting before touching the seeded tree')
    }
    console.log('step 2: renaming the seeded root → /home/Photos')
    try {
      await client.renamePath(OLD_ROOT, 'Photos')
    } catch (err) {
      console.error(`step 2 FAILED (${err instanceof Error ? err.message : '?'}) — rolling back step 1`)
      await client.renamePath(APP_FOLDER_AWAY, 'Photos')
      throw err
    }

    // 6. Final state.
    const afterHome = await listNames(client, '/home')
    console.log(`/home entries after relocation: [${afterHome.join(', ')}]`)
    if (afterHome.includes('Photo')) throw new Error(`${OLD_ROOT} still listed after the rename`)
    const finalNew = await listNames(client, NEW_ROOT)
    console.log(`${NEW_ROOT} entries (${finalNew.length}): [${finalNew.join(', ')}]`)
    if (finalNew.length !== oldEntries.length) throw new Error(`entry-count mismatch after relocation: ${finalNew.length} vs ${oldEntries.length}`)
    console.log('RELOCATION OK — run verify-seed next, then the items/timeline probes.')
  } finally {
    await client.logout()
    console.log('logged out')
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
