---
name: factory-mission-resume
description: Resume a paused Factory Droid mission directly in the repository, preserving its mission artifacts and validation state without using Droid or Factory's runner.
argument-hint: "[mission path or working directory]"
---

# Factory Mission Resume (Droid-free)

Use this skill when a Factory mission is paused, usage-limited, abandoned, or otherwise needs to continue without Factory Droid.

## What this does

This is a **semantic resume**, not a native Factory resume. It reuses the mission's durable artifacts and continues the next feature with the current agent and local tools. It must never call Droid, Factory's `start_mission_run`, or try to impersonate a worker session. Factory UI will still show `paused` — only the work and durable artifacts advance.

## 1. Locate the mission

- Arg supplied: treat it as mission dir (contains `features.json`) or repo dir (contains `working_directory.txt` back-pointer); resolve the other side.
- No arg: match `$HOME/.factory/missions/*/working_directory.txt` against current working directory.
- Multiple matches: stop and ask.

## 2. Read state before editing (never assume runner memory is current)

Mission dir layout (observed SynPhoNeo; older missions may use repo-root `.factory/` — check both, prefer mission dir):

| Artifact | Path | Notes |
|---|---|---|
| plan | `mission.md`, `architecture.md` | scope + module layout |
| queue | `features.json` | array order = execution order |
| contract | `validation-contract.md` | `VAL-<AREA>-###` assertions + evidence rules |
| validation status | `validation-state.json` | `pending` / `passed` (+ `validatedAtMilestone`); entries may be bare `{status}` — adding `verifiedAt`/`note` fields is fine |
| runner state | `state.json` | historical (`paused` is expected); do not rewrite |
| log | `progress_log.jsonl` | `worker_failed`, `mission_paused` entries are ground truth |
| worker guidance | `AGENTS.md` (boundaries, gates), `services.yaml`, `init.sh` | ports, start/stop/healthcheck |
| knowledge | `library/`, `skills/<worker>/SKILL.md` | per-worker procedure |
| history | `handoffs/`, `worker-transcripts.jsonl`, `validation/<milestone>/` synthesis | prior work + validator reports |
| repo | path in `working_directory.txt` | `git status`, `git log`, `git diff` |

Also read: the selected feature's `skillName` skill file, and `library/user-testing.md` for UI validation recipes.

## 3. Choose the continuation feature

`features.json` schema per feature: `id, description, skillName, milestone, preconditions, expectedBehavior, verificationSteps?, fulfills[], status, workerSessionIds?, currentWorkerSessionId?, completedWorkerSessionId?`.

- `in_progress` whose latest `progress_log.jsonl` entry is `worker_failed` / `worker_exited_without_handoff` with no handoff file → resume it (inspect diff + transcript first; keep good partial work).
- Otherwise first `pending` in array order. Ignore `completed` / `cancelled`.
- `fulfills: null/[]` + `skillName: scrutiny-validator|user-testing-validator` = validator features: never claim assertions; run their checks manually (see §5).
- `fulfills` uniqueness: each `VAL-*` ID belongs to exactly one feature. Never move or duplicate it.
- Sealed milestones (all features `completed` + validator synthesis `passed`, e.g. `m0-probe-skeleton`): never add or reopen work there. New debt goes to a `misc-*` or follow-up milestone feature.

## 4. Preserve mission constraints

Follow `AGENTS.md` Mission Boundaries + Directives verbatim: port range (SynPhoNeo: gateway `3100`, web `3101`, throwaways within `3100–3199`), off-limits ports/accounts/NAS-write APIs, `.env.nas` stays gitignored and never logged, concurrency limits (gateway semaphores, ≤3 browser validators, single-fork NAS integration). The validation contract defines done — do not lower it because Droid is unavailable.

## 5. Work as the implementation worker (one feature only)

1. Follow the feature's `skillName` procedure (e.g. `product-worker`: TDD red-first, DTO-only mappers, no mock DSM, no UI library).
2. Check `preconditions`; if unmet, stop and report instead of guessing.
3. Run `init.sh` semantics (clear stale `3100/3101` listeners, verify with `lsof`), start services only via `services.yaml` commands, stop everything started before finishing. Services may ALREADY be running: classify every listener as **yours** (started by a prior droid-free session — restart/kill allowed) vs **the user's** (pre-existing dev servers — leave running, never kill). Record the PID of every process you start (write it to a `/tmp` pid file) so teardown and mid-session restarts are exact. Reconstruct restart env from committed-recipe sources (`.env.nas`, `.fixtures/session-secret`, package scripts), never from memory.
4. Verify: scoped `typecheck` + `lint` per touched package; targeted unit/integration specs (full `pnpm test` is the milestone gate, slow + real-NAS). UI-facing behavior requires the real surface (`agent-browser` on `3101` / curl on `3100`) — no fabricated screenshots or logs.
5. Human-only blocker (missing credential, NAS unreachable, account lockout, external hardware): stop with exact blocker + minimum user action. NAS-down is reported as blocker, never worked around by touching the NAS.

## 6. Update durable state only after verification

- Append a `droid-free` note to `progress_log.jsonl`; leave `state.json` (`paused`) and Factory auth/session/cache files untouched.
- `features.json`: set `completed` only when `expectedBehavior` + verification steps genuinely pass. Preserve `workerSessionIds` history; set session fields to null or omit rather than faking a worker ID. Preserve `fulfills` ownership.
- `validation-state.json`: flip `pending`→`passed` only from actual evidence (tests + interactive checks). Never mark untested assertions passed. Fixture-limited assertions that the synthetic library cannot exercise resolve to **user real-world validation** only with explicit user consent: feature gets a RESOLVED note, the assertion **stays `pending`**, and the recipe moves to the acceptance doc's user-manual checklist.
- Batch verification state (results JSONs from sweep scripts) must be **merged into `validation-state.json` immediately after each run** — phase scripts that rewrite a shared results file will silently clobber earlier flips.
- Debt (`discoveredIssues`, `whatWasLeftUndone`, skipped QA): create or update a follow-up/`misc-*` feature; never silently drop. Do not mark the mission complete until every assertion is `passed` or resolved-to-user-validation as above.
- Commits: conventional message, only mission files. Never stage unrelated user changes (user's `.gitignore` edits, `.agents/`, scratch env files).

## 7. Live browser verification with raw CDP (when a batch of assertions needs one sweep)

When many browser-journey/style assertions are pending at once, write ONE sweep script per phase instead of driving agent-browser per check. Reuse the repo's perf-runner CDP machinery (e.g. `tools/src/perf/cdp.ts` `Cdp`/`launchChrome`, `pagejs.ts` `AUDIT`) — raw CDP beats per-subcommand agent-browser invocations for sweeps, and known agent-browser gaps (`wait --fn` hangs) are avoided by **evaluate + sleep polling loops** everywhere instead of fixed waits.

Rules learned the hard way:

- **Fail = harness bug first.** Before suspecting the app, check: selector targets the real scroller (the app shell may be `overflow:hidden` with an inner `.view-pane` doing the scrolling), attribute casing/format (`data-month="5"` vs `"05"`), request body shape (flat `{space, from, to, offset, limit}` vs nested `{filter:{...}}` — a wrong shape is silently DROPPED and the request returns unfiltered data), and CDP event validity (`mouseClicked` does not exist — use `mousePressed`+`mouseReleased` pairs).
- **Latency-aware polling.** A real NAS answers page fetches in ~1.5–2s; fixed sleeps shorter than that miss async UI updates (error copy, exif lines, section render). Poll with generous deadlines; give scroll walks ~2s per stop so engine fetches can land. TEST-NET blackhole addresses take ~10s (gateway connect timeout) — poll ≥30s for unreachable-NAS copy.
- **Crossing virtualized boundaries needs distance or settle.** 12 keyboard navigations will not cross a 200-item page edge or a month boundary at ~200 items/month — walk 210+ items, or jump + discrete stops. The exif/info line only updates when navigation settles; sample after a pause, not mid-walk.
- **Backend-backed checks over DOM guesses.** Compare rendered ids against an `/api/items` window (UTC epoch seconds) rather than parsing screenshots; use the DOM `AUDIT` snippet for top-cell/month integrity.
- **Auth discipline on shared NAS accounts.** Repeated logins trip DSM auto-block. ONE login per campaign (reuse the session cookie — `SPN_SESSION_COOKIE` env in the perf session module); deliberate wrong-OTP submissions only with user consent AND auto-block protection removed; count and log every failed attempt.
- **Never read secrets into scripts that print them** — load via config helpers (`loadNasConfig`), keep values out of logs/results/commits.

## 8. Finish sequence (when the last feature completes)

1. Flip every remaining verifiable assertion via a tsx script; report leftovers honestly (deliberately-deferred IDs with their reason).
2. Append a `droid_free_resume_completed` entry to `progress_log.jsonl` (same `{timestamp, type, featureId, note, blockerEncountered}` format).
3. Commit repo changes (docs/decisions/manual-checklist updates, any sweep-driven fixes). Mission files in `$HOME/.factory/missions/` are outside the repo — they advance via the tsx scripts, not commits.
4. Teardown: stop every process you started (verify ports free with `lsof`); leave the user's processes and any service the user is actively using running.
5. Final report: features X/Y completed; remaining pending assertions = only the deliberately-deferred ones; `state.json` still `paused` — mark that resuming through Factory's runner is the user's option if they want Factory UI to reflect completion.

## Output

Report: mission + repo selected; feature resumed (+ reason it was eligible); files changed; verification commands + results; assertions actually proven (stay `pending` otherwise); blockers/remaining work; next feature in Factory array order. State explicitly: **droid-free semantic resume, not a native Factory run**.
