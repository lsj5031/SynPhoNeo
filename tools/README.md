# synphoneo-tools

Mission tooling: M0 probe kit (→ `API_MAP.md`), synthetic fixture library
(generator + File Station uploader), TOTP/device-token login helper,
thumbnail-readiness monitor, and a TCP forwarder for NAS-down validation.
Product/validation requirements: [PRD.md](../PRD.md) §1.1 and §9. The checked-in
fixture definition is [src/fixtures/plan.ts](src/fixtures/plan.ts); generated
`manifest.json` records the local run. The old `architecture.md` and mission
`library/fixtures.md` are not repository resources. Probe results:
[API_MAP.md](../API_MAP.md).

Build first (CLI entry points run from `dist/`):

```bash
pnpm --filter synphoneo-tools build
```

All NAS credentials come from the gitignored `/.env.nas` (loaded by
`src/config.ts`) — no values are ever printed. All NAS writes are hard-confined
to the test account's `/home` (`src/upload/paths.ts`, unit-tested); the only
write APIs used are `SYNO.FileStation.Upload`, the CreateFolder empty-folder
fixture, and exact-path Delete cleanup.

## M0 probe kit (`src/probes/` → `API_MAP.md`)

```bash
pnpm --filter synphoneo-tools probe                     # full kit, serial, ~7 min
pnpm --filter synphoneo-tools probe -- --only apiInfo,facets
```

Runs every PRD §9 + research §16 probe against the REAL NAS with the verified
login recipe, records sanitized JSON fixtures into `.fixtures/probe-fixtures/`
(gitignored, for comparison against `API_MAP.md`) and a sanitized session log into
`.fixtures/probe-runs/<ts>/`, then logs out. Read-only except the two
mission-sanctioned FileStation writes (empty-folder fixture
`/home/Photos/zz-probe-empty` — kept for validators — and one probe image that
is deleted again). Output lines are the raw material for `API_MAP.md`; see its
§9 table + PENDING-INDEX rows for what still needs a populated Photos index.

## TOTP / login helper

```bash
pnpm --filter synphoneo-tools totp          # codes       → print +1/0/+2 codes (+1 first)
pnpm --filter synphoneo-tools totp login    # real login  → device token when saved,
                                            #               else TOTP windows +1/0/+2
```

The first `login` performs the TOTP dance (NAS clock ~30–60 s ahead → `+1`
window first) and persists the returned device token to
`.fixtures/nas-did.json` (gitignored). Every later login — CLI, uploader,
verifier, monitor — skips OTP via the device token. Never prints secrets.

## Fixture generator

```bash
pnpm --filter synphoneo-tools generate -- [--out <dir>] [--seed 42] [--jobs 8]
                                          [--photos-only] [--videos-only]
```

Renders the deterministic plan (`src/fixtures/plan.ts`) to
`.fixtures/library/`: 20,000 JPEGs (640×480, 30–80 KB, solid colors + shapes,
2018 deliberately solid) with spliced EXIF (Make/Model/LensModel +
DateTimeOriginal, NO GPS), 60 10 s h264 MP4s, 3 live pairs (JPEG +
same-basename MOV). Deterministic: same seed → same plan and bytes (magick
gets an explicit `-seed`, ffmpeg an explicit creation_time). Re-runs skip
existing files. `manifest.json` records counts.

## Uploader (File Station, test home only)

```bash
pnpm --filter synphoneo-tools seed --                       # DRY-RUN: plan only
pnpm --filter synphoneo-tools seed -- --execute             # real upload, resumable
pnpm --filter synphoneo-tools seed -- --execute --limit 20  # smoke test
```

Batched, low concurrency (`--concurrency 1..8`, default 3), resumable via
`.fixtures/upload-ledger.json` (re-runs skip completed files), bounded retries,
119 → one re-login. Remote paths are computed from the plan and
`assertTestHomePath`-checked — uploads can only land in `/home/Photos/YYYY/MM`
(D18: the root this DSM's Photos app indexes).

## Library relocation (one-shot, executed 2026-09-08)

```bash
pnpm --filter synphoneo-tools relocate            # DRY-RUN: recon + plan
pnpm --filter synphoneo-tools relocate -- --execute
```

The original seed went to `/home/Photo`, which this DSM's Photos app does NOT
index (D18). `relocate` moved the whole tree (10 year folders +
`zz-probe-empty`) into `/home/Photos` and updated the tools' root constants.
Mechanism note: this account's `SYNO.FileStation.CopyMove` is 400-broken on
every documented shape (API_MAP §4.11), so the tool performs a RENAME root
swap — the empty Photos-app folder is renamed aside
(`/home/zz-photos-app-empty`, left in place, EMPTY) and the seeded root takes
its place (`/home/Photo` → `/home/Photos`). Zero deletions; resumable by
construction (re-lists the home each run); never uploads anything.

## Post-seed verification

```bash
pnpm --filter synphoneo-tools verify-seed
```

Lists every `/home/Photos/YYYY/MM` month folder via `SYNO.FileStation.List`
(read-only) and compares per-year file counts against the plan
(20,066 files = 20,066 Photos items — per PRD D29 the synthetic live pairs
never merge on this build, so no type:'live' row exists).

## Thumbnail-readiness monitor

```bash
pnpm --filter synphoneo-tools thumbnail-status [--watch <seconds>]
```

Reports the NAS background-indexing state via `SYNO.Foto.Browse.Unit
get_thumbnail_status` (candidate check — API_MAP.md finalizes the shape).
20k thumbnails take hours; PERF validation waits for `READY`.

## TCP forwarder (NAS-down validation, case 13)

```bash
pnpm --filter synphoneo-tools forwarder -- [--listen 3150] [--target http://<host>:<port>]
# default target: NAS_URL from .env.nas; listens on 127.0.0.1:3150
```

Raw TCP front-door for outage testing: point a client at `http://127.0.0.1:3150`
in place of the NAS address, then kill the forwarder (by PID) to simulate a NAS
outage mid-session. Never touch the real NAS.

## Tests

```bash
pnpm --filter synphoneo-tools test              # pure logic (no NAS)
pnpm --filter synphoneo-tools test:integration  # real NAS, serial
```
