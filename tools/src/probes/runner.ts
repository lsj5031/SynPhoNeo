/**
 * M0 probe-kit runner (PRD §9 + research §16) — runs every probe SERIALY
 * against the REAL seeded NAS, records sanitized JSON fixtures into
 * `.fixtures/probe-fixtures/` and a sanitized session log into
 * `.fixtures/probe-runs/<ts>/`, and prints the measurements that API_MAP.md
 * documents. Read-only discipline: the only writes are the two
 * mission-sanctioned FileStation operations (CreateFolder empty-folder
 * fixture + one probe image, exact-path-deleted afterwards).
 *
 *   pnpm --filter synphoneo-tools build
 *   pnpm --filter synphoneo-tools probe                # full kit
 *   pnpm --filter synphoneo-tools probe -- --only apiInfo,facets
 *
 * Always: serial calls (NAS discipline), logged-out at the end, no secret
 * (sid/did/password/TOTP) in any output — sanitize.ts scrubs before writing.
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { NasClient } from '../nasClient.js'
import { loadNasConfig } from '../config.js'
import { sanitizeJson } from './sanitize.js'
import type { Envelope, ProbeContext, ProbeModule, ProbeState, RecordedCall } from './types.js'
import { apiInfoProbe } from './p_apiInfo.js'
import { authRecipeProbe, sessionLifecycleProbe } from './p_authRecipe.js'
import { facetsProbe } from './p_facets.js'
import { itemsProbe } from './p_items.js'
import { timelineProbe } from './p_timeline.js'
import { keywordProbe } from './p_keyword.js'
import { folderMetaProbe } from './p_folderMeta.js'
import { filterMatrixProbe } from './p_filterMatrix.js'
import { limitsProbe } from './p_limits.js'
import { fileStationProbe, cleanupProbeWorkspace } from './p_filestation.js'
import { thumbnailProbe } from './p_thumbnail.js'
import { downloadProbe } from './p_download.js'
import { streamingProbe } from './p_streaming.js'
import { diffProbe } from './p_diff.js'
import { errorsProbe } from './p_errors.js'
import { fotoTeamProbe } from './p_fotoTeam.js'
import { timezoneProbe } from './p_timezone.js'
import { followUpProbe } from './p_followup.js'
import { d12BoundaryProbe } from './p_d12boundary.js'

/** Adapter so the cleanup helper fits the probe list. */
async function cleanupRun(ctx: ProbeContext): Promise<string[]> {
  return cleanupProbeWorkspace(ctx)
}
const cleanupProbeWorkspaceModule: ProbeModule = { name: 'cleanupProbeWorkspace', run: cleanupRun }

const PROBES: ProbeModule[] = [
  apiInfoProbe,
  authRecipeProbe,
  facetsProbe,
  itemsProbe,
  folderMetaProbe,
  timelineProbe,
  keywordProbe,
  filterMatrixProbe,
  limitsProbe,
  fileStationProbe, // CreateFolder + tiny image upload + index poll
  thumbnailProbe, // needs sample ids (+ tiny image when indexed)
  downloadProbe,
  streamingProbe,
  diffProbe,
  timezoneProbe, // needs facet buckets + tiny image
  followUpProbe, // populated-run gap closers: unit-id space, get_exif, time-filter matrix, D12, sub-240 READY
  d12BoundaryProbe, // proves the day-inclusive end rule + newest-in-month D12 verdict
  errorsProbe,
  fotoTeamProbe,
  cleanupProbeWorkspaceModule, // delete zz-probe-small (exact-path)
  sessionLifecycleProbe, // LAST: disturbs sessions (107/119)
]

interface CliOptions {
  only?: string[]
}

function parseArgs(argv: string[]): CliOptions {
  const opts: CliOptions = {}
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!
    if (arg === '--') continue // pnpm separates script args with `--`
    if (arg === '--only') {
      opts.only = (argv[++i] ?? '').split(',').map((s) => s.trim()).filter(Boolean)
    } else {
      throw new Error(`unknown option: ${arg}`)
    }
  }
  return opts
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2))
  const cfg = loadNasConfig()
  const client = new NasClient(cfg)

  // Secrets scrubbed from every output; sid/did appended right after login.
  const secrets: string[] = [cfg.password, cfg.totpSecret]
  const fixturesDir = join(import.meta.dirname, '..', '..', '..', '.fixtures', 'probe-fixtures')
  const runDir = join(import.meta.dirname, '..', '..', '..', '.fixtures', 'probe-runs', new Date().toISOString().replace(/[:.]/g, '-'))
  mkdirSync(fixturesDir, { recursive: true })
  mkdirSync(runDir, { recursive: true })

  const state: ProbeState = { apiVersions: {}, timeBuckets: [], childFolderIds: [], albums: [] }
  const calls: RecordedCall[] = []
  const writtenFixtures: string[] = []
  const summaries = new Map<string, string[]>()

  const t0 = Date.now()
  await client.login()
  const loginMs = Date.now() - t0
  const sid = client.currentSid()
  if (sid) secrets.push(sid)
  const did = client.currentDid()
  if (did) secrets.push(did)
  console.log(`login OK (${loginMs}ms, device-token path; credentials never printed)`)

  const makeContext = (probeName: string): ProbeContext => ({
    probeName,
    client,
    config: cfg,
    secrets,
    state,
    async call(api, version, method, params = {}, timeoutMs = 30_000) {
      const { json, elapsedMs } = await client.callRaw(api, version, method, params, { timeoutMs })
      calls.push({
        probe: probeName,
        api,
        version,
        method,
        params: Object.fromEntries(
          Object.entries(params)
            .filter(([, v]) => v !== undefined)
            .map(([k, v]) => [k, typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v)]),
        ),
        elapsedMs,
        success: json.success,
        code: json.error?.code,
      })
      return json as Envelope
    },
    async binary(api, version, method, params = {}, timeoutMs = 60_000) {
      const res = await client.fetchRaw(api, version, method, params, { timeoutMs })
      calls.push({
        probe: probeName,
        api,
        version,
        method,
        params: Object.fromEntries(
          Object.entries(params)
            .filter(([, v]) => v !== undefined)
            .map(([k, v]) => [k, typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v)]),
        ),
        elapsedMs: res.elapsedMs,
        success: res.status >= 200 && res.status < 300,
        code: res.status,
      })
      return res
    },
    fixture(name, data) {
      const safe = sanitizeJson(data, secrets)
      writeFileSync(join(fixturesDir, name), JSON.stringify(safe, null, 2))
      if (!writtenFixtures.includes(name)) writtenFixtures.push(name)
    },
  })

  const selected = opts.only ? PROBES.filter((p) => opts.only!.includes(p.name)) : PROBES
  if (selected.length === 0) {
    throw new Error(`--only matched nothing (available: ${PROBES.map((p) => p.name).join(', ')})`)
  }

  const failures: string[] = []
  for (const probe of selected) {
    const ctx = makeContext(probe.name)
    console.log(`\n== probe: ${probe.name} ==`)
    try {
      const lines = await probe.run(ctx)
      summaries.set(probe.name, lines)
      for (const line of lines) console.log(`  ${line}`)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      failures.push(`${probe.name}: ${msg}`)
      summaries.set(probe.name, [`PROBE FAILED: ${msg}`])
      console.error(`  PROBE FAILED: ${msg}`)
    }
  }

  // Sanitized session log (gitignored, working artifact).
  writeFileSync(
    join(runDir, 'calls.json'),
    JSON.stringify({ totalCalls: calls.length, loginMs, calls: sanitizeJson(calls, secrets) }, null, 2),
  )
  writeFileSync(
    join(runDir, 'summary.md'),
    [...summaries.entries()].map(([name, lines]) => `## ${name}\n${lines.map((l) => `- ${l}`).join('\n')}`).join('\n\n'),
  )

  // Final logout (sessionLifecycle already killed the session when it ran).
  try {
    await client.logout()
  } catch {
    /* session may already be dead — that is fine here */
  }

  console.log(`\n== done == ${calls.length} calls in ${Math.round((Date.now() - t0) / 1000)}s`)
  console.log(`fixtures written → .fixtures/probe-fixtures/: ${writtenFixtures.join(', ') || 'NONE'}`)
  console.log(`session log → ${runDir}`)
  if (failures.length > 0) {
    console.error(`FAILURES (${failures.length}): ${failures.join(' | ')}`)
    process.exitCode = 1
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
