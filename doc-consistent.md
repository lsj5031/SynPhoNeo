# Documentation Consistency Audit — SynPhoNeo

> **Historical record.** This audit reviews the web + gateway version, which was removed in `42a0cd5`. The paths it cites no longer exist; the app is now the native client in `client-nsh/`.

Status: original audit retained below as historical review. See [reviewed resolutions and qualifications](docs/DOC-CONSISTENCY-RESOLUTION.md) before treating findings as current.

**Auditor scope:** `README.md` + all 15 files under `docs/` and `tools/README.md`, compared against 191 TypeScript/TSX sources, 4 package manifests, `.env.nas.example`, `Dockerfile`, and the vitest/playwright configs.

**Method:** every claim below was checked against code or by execution. Where a claim was verified *empirically* (booting the gateway, running the build, running the suite), the command and observed output are cited. Nothing is inferred from naming alone.

**Baseline:** `main` @ `0545334`, working tree clean except `web/dist` / `gateway/dist` build output.

**Summary of the four highest-value results:**

1. The documented production-start command in `docs/OPERATIONS.md` **does not work** — and a *corrected* relative path crashes the process. Verified by booting the gateway. Docker is unaffected because the image sets an absolute path, which is why this survived.
2. `PRD.md` §8.2 states an absolute invariant — *"不在表里的 method 一律 403"* (anything not in the table gets 403) — that the implementation violates in six places.
3. Two cookies are set; only one is documented, and the undocumented one is deliberately JS-readable.
4. The test-count and bundle-size figures in the performance docs are stale; the actual suite is **765** tests and the actual shipped sidecars are **86.89 kB**.

---

## P1 — Core functionality mismatch (following the docs fails)

### [01] Documented production start serves no web UI at all
- **Severity**: P1
- **Location**: `docs/OPERATIONS.md:29` vs `gateway/src/server.ts:133-135`
- **Evidence**:
  - *Doc Claim*: `PORT=3100 WEB_DIST_DIR=../web/dist node gateway/dist/main.js` — presented under "Build + production-style start".
  - *Code Reality*: the path is resolved against `process.cwd()` via `join(candidate, 'index.html')` and, when that check fails, `webRoot` becomes `undefined` and static serving is **silently skipped**. From the repo root, `../web/dist` resolves to `/Users/you/Code/web/dist`, which does not exist.
  - *Executed proof*:
    ```
    $ PORT=3199 NAS_URL=http://127.0.0.1:9 WEB_DIST_DIR=../web/dist node gateway/dist/main.js &
    $ curl -s -o /dev/null -w "status=%{http_code}\n" http://127.0.0.1:3199/
    status=404
    {"code":404,"message":"接口不存在"}
    ```
- **Impact**: A developer follows the documented "production-style start", sees the process boot cleanly with no warning, then gets a JSON 404 on `/`. The SPA is never mounted. The failure is silent, which makes it expensive to diagnose — the natural assumption is that the build failed.
- **Recommendation**: Change the doc to `WEB_DIST_DIR="$PWD/web/dist"`. Independently, make the silent branch loud: log a warning when `WEB_DIST_DIR` is set but `existsSync` fails, so this class of typo is self-reporting.
- **Principle**: Code as Truth; Runnable.

### [02] Any *relative* `WEB_DIST_DIR` crashes the gateway at startup
- **Severity**: P1
- **Location**: `docs/OPERATIONS.md:29`, `docs/OPERATIONS.md:130` vs `gateway/src/server.ts:138`
- **Evidence**:
  - *Doc Claim*: the table describes `WEB_DIST_DIR` only as "Directory of the built SPA to serve", with no path-form requirement.
  - *Code Reality*: `fastifyStatic` is registered with `root: webRoot` — the raw, unresolved candidate. `@fastify/static` requires an absolute path.
  - *Executed proof*:
    ```
    $ PORT=3198 NAS_URL=http://127.0.0.1:9 WEB_DIST_DIR=./web/dist node gateway/dist/main.js
    {"level":50,"msg":"\"root\" option must be an absolute path","msg":"startup.failed"}
    ```
    With the absolute form the same server works correctly:
    ```
    $ WEB_DIST_DIR="$PWD/web/dist" node gateway/dist/main.js
    status=200 type=text/html; charset=utf-8
    <!doctype html><html lang="zh-CN">
    # hashed asset, gzip sidecar:
    status=200 size=83508 enc=application/javascript; charset=utf-8
    cache-control: public, max-age=31536000, immutable
    content-encoding: gzip
    ```
- **Impact**: There is a one-line-wide band of values — `./web/dist`, `web/dist` — that pass the doc's description, pass the existence check, and then hard-kill the process. The failure mode differs from [01] (crash vs silent 404), so a reader who fixes [01] by trying `./web/dist` makes things worse.
- **Recommendation**: `resolve()` the candidate against `cwd` in `server.ts` before both the `existsSync` check and the `root` option. This fixes [01] and [02] together and makes every relative form behave as documented.
- **Principle**: Code as Truth; User Promise First.

### [03] `PRD.md` §8.2 whitelist invariant is violated by the implementation
- **Severity**: P1
- **Location**: `PRD.md:464` vs `gateway/src/dsm/whitelist.ts:9-32`
- **Evidence**:
  - *Doc Claim*: `PRD.md:464` — "不在表里的 method 一律 403" (any method not in the table returns 403). The table at `PRD.md:445-462` is declared the complete read-only surface.
  - *Code Reality*: `READ_METHODS` contains six method names with no row in the PRD table:
    | Whitelisted method | PRD table row |
    |---|---|
    | `Browse.Item get` | absent (`PRD.md:449-451,458` lists `list`, `list_with_filter`, `count`, `count_with_filter`, `get_exif`, `list_basic_timeline_info_with_filter`) |
    | `Browse.Item list_basic_timeline_info` | absent (only the `_with_filter` variant appears, `PRD.md:451`) |
    | `Browse.Timeline get_with_filter` | absent (`PRD.md:451` lists only `get`) |
    | `Browse.Folder count` | absent (`PRD.md:456` lists `list / get`) |
    | `Browse.Folder get` | present but see [07] |
    | `Browse.Diff get_version` | absent (`PRD.md:461` lists only `get`) |
- **Impact**: The PRD is the security contract, and it asserts a closed set. The implementation's set is larger. A security reviewer auditing against §8.2 would conclude `get_version`, `Folder count` and `Timeline get_with_filter` are 403-rejected; they are not. The doc understates the reachable NAS surface.
- **Recommendation**: Either add the six rows to §8.2, or delete the unused entries from `whitelist.ts` (see [07] — five of the six are dead) and keep the PRD as the closed set. Deleting is the better outcome: it shrinks attack surface *and* makes the doc true.
- **Principle**: Contract Priority; Security by Default.

### [04] A second, JS-readable cookie is set but never disclosed
- **Severity**: P1
- **Location**: `README.md:246-248`, `docs/OPERATIONS.md:225` vs `gateway/src/sessions.ts:19`, `gateway/src/routes/auth.ts:55-57`
- **Evidence**:
  - *Doc Claim*: `README.md:247` — "Your session cookie is `HttpOnly` (web pages can't read it)". `docs/OPERATIONS.md:225` refers to "Login and thumbnail-namespace cookies" without describing the latter's flags.
  - *Code Reality*: two cookies are set on login. `spn_cns` (`CNS_COOKIE`) is serialised with `httpOnly: false` at three sites — `auth.ts:57`, `auth.ts:85`, `server.ts:160` — so `serializeCookie` skips the `HttpOnly` token (`sessions.ts:194`). The code is explicit that this is deliberate: *"an opaque token the browser stamps onto thumbnail URLs so an account switch cannot reuse another account's browser-cached image. Readable by JS (not a credential)."*
  - Cookie inventory: `spn_session` (HttpOnly), `spn_did` (HttpOnly), `spn_cns` (**not** HttpOnly). `SameSite=Lax`, `Path=/` on all three; no `Secure` on any.
- **Impact**: A reader auditing cookie security from the docs learns about one cookie and concludes the design is uniformly HttpOnly. Any injected script can read `spn_cns`. The risk is genuinely low — it is a namespace token, not a credential, and the code says so — but the documentation is the only place a reviewer would learn the boundary exists, and it does not.
- **Recommendation**: In `README.md`'s security section, name all three cookies and state plainly that `spn_cns` is intentionally script-readable because the browser must stamp it onto thumbnail URLs, and that it carries no authority.
- **Principle**: Security by Default; Terminology Alignment.

### [05] "Remember this device" cannot be revoked, and survives logout undocumented
- **Severity**: P1
- **Location**: `docs/OPERATIONS.md:225` vs `gateway/src/routes/auth.ts:83-86`, `gateway/src/sessions.ts:12,21`
- **Evidence**:
  - *Doc Claim*: `docs/OPERATIONS.md:225` — "Login and thumbnail-namespace cookies persist across browser restarts. Their lifetime follows `SESSION_TTL` … logout clears both."
  - *Code Reality*: logout clears exactly two cookies:
    ```ts
    reply.header('set-cookie', [
      serializeCookie(SESSION_COOKIE, '', { expire: true }),
      serializeCookie(CNS_COOKIE, '', { expire: true, httpOnly: false }),
    ])
    ```
    `DID_COOKIE` (`spn_did`) appears at only three sites in the whole gateway — read at `auth.ts:37`, set at `auth.ts:61`, and its `MAX_AGE` at `sessions.ts:21` (`30 * 24 * 60 * 60`). It is **never expired**, and the route table (`/api/login`, `/api/logout` + 10 read routes) contains no forget-device endpoint.
- **Impact**: Two consequences. First, "logout clears both" is technically true but reads as though logout forgets the device; a user on a shared machine who logs out expecting to revoke the remembered 2FA approval has not. Second, there is no in-app way to revoke it at all — only manually clearing site cookies, which no document mentions. For a device-approval grant that outlives sessions by 30 days, that is a real gap in a security-relevant user journey.
- **Recommendation**: State the behaviour explicitly in `docs/OPERATIONS.md` ("logout does not clear the remembered-device cookie; it expires after 30 days or when you clear site cookies"), and note the absence of a revoke control as a known limitation in the README.
- **Principle**: User Promise First; Security by Default.

---

## P2 — Missing fields, wrong values, incomplete examples

### [06] `NAS_CA_FILE` silently overrides `NAS_TLS_INSECURE`
- **Severity**: P2
- **Location**: `docs/OPERATIONS.md:131-132` vs `gateway/src/dsm/client.ts:538-541`
- **Evidence**:
  - *Doc Claim*: `NAS_CA_FILE` is "Path to a CA bundle used to verify the NAS certificate (alternative to `NAS_TLS_INSECURE`)". "Alternative" implies the user picks one.
  - *Code Reality*: the two are not alternatives — the CA file wins unconditionally:
    ```ts
    let ca: Buffer | undefined
    if (config.nasCaFile !== undefined) ca = readFileSync(config.nasCaFile)
    const rejectUnauthorized = ca !== undefined ? undefined : !config.nasTlsInsecure
    const connect = ca !== undefined ? { ca, rejectUnauthorized: true } : { rejectUnauthorized }
    ```
    With `NAS_CA_FILE` set, `rejectUnauthorized` is hard-`true` and `NAS_TLS_INSECURE` is never consulted.
- **Impact**: A user who sets both — reasonably, to "use my CA but stay lenient" — gets strict verification, the opposite of intent, and a certificate error whose cause is not discoverable from the docs. The precedence is a good design; it is simply invisible.
- **Recommendation**: Document the precedence: "If both are set, `NAS_CA_FILE` wins and `NAS_TLS_INSECURE` is ignored."
- **Principle**: Code as Truth; Terminology Alignment.

### [07] Five whitelisted methods are unreachable dead surface
- **Severity**: P2
- **Location**: `gateway/src/dsm/whitelist.ts:12-31` vs `gateway/src/routes/*.ts`
- **Evidence**: grepping every gateway route/mapping for these method names yields no call site outside `whitelist.ts`:
  | Whitelisted | Called by gateway? | Used by |
  |---|---|---|
  | `Browse.Diff get_version` | no | `tools/src/probes/p_diff.ts:13` only |
  | `Browse.Diff get` | no | `tools/src/probes/p_diff.ts:17` only |
  | `Browse.Folder get` | no | — |
  | `Browse.Folder count` | no | — |
  | `Browse.Item list_basic_timeline_info` | no | — |
  | `Browse.Item list_basic_timeline_info_with_filter` | no | — (superseded by `Timeline get_with_filter`, `data.ts:68`) |
- **Impact**: Six read-only pairs are reachable in principle and dead in practice. `API_MAP.md:34` already labels Diff "probe only (P1-optional)" and `PRD.md:461` marks it "P1 可选" — so the docs and the code agree the *feature* is not shipped, while the gateway still carries the allowance. Combined with [03], this is the cheapest real fix in the audit: deleting these entries makes §8.2 true and removes six pairs of attack surface.
- **Recommendation**: Remove the dead entries from `READ_METHODS`; if Diff is genuinely planned, add a comment marking it reserved-for-P1 so the next reader knows it is deliberate.
- **Principle**: Layer Boundaries; Code as Truth.

### [08] `docs/PERFORMANCE-IMPLEMENTATION.md` test counts are stale
- **Severity**: P2
- **Location**: `docs/PERFORMANCE-IMPLEMENTATION.md:23` vs actual `pnpm test`
- **Evidence**:
  - *Doc Claim*: "Final unit results total **742 tests** (57 tools, 296 gateway, 389 web)".
  - *Code Reality*: `pnpm test` on the current tree:
    ```
    tools   Test Files 11 passed (11) | Tests 60 passed (60)
    gateway Test Files 21 passed (21) | Tests 296 passed (296)
    web     Test Files 30 passed (30) | Tests 409 passed (409)
    ```
    Total **765**. Tools 57→60, web 389→409; gateway 296 is the only figure still correct.
  - *Contrast*: `docs/PERFORMANCE-RECENT-QUERIES.md:30` correctly says "all **409 web unit tests** passed" — so the repo contains a current figure and a stale one side by side.
- **Impact**: A reviewer using the older doc to judge suite health undercounts by 23 tests. More importantly, `PERFORMANCE-IMPLEMENTATION.md` presents its numbers as "Final" while `PERFORMANCE-RECENT-QUERIES.md` supersedes them; nothing marks the former as superseded. `docs/DELIVERY-AUDIT-2026-09-10.md:42-45` gets this right — it labels its own older numbers "Superseded by the current run below" — so the convention exists and was simply not applied here.
- **Recommendation**: Update to 765 (60/296/409), or add the same "superseded by PERFORMANCE-RECENT-QUERIES.md" banner that DELIVERY-AUDIT uses.
- **Principle**: Code as Truth.

### [09] `tools/README.md` cites a file that does not exist
- **Severity**: P2
- **Location**: `tools/README.md:6`
- **Evidence**:
  - *Doc Claim*: "Normative fixture spec: `architecture.md` §6".
  - *Code Reality*: no `architecture.md` in the repository — `ls architecture.md` → *No such file or directory*; `git ls-files | grep -i architecture` → no matches. The 15 tracked Markdown files contain no such document.
  - *Root cause*: commit `287c8be` ("PRD renamed from Foto Fast") consolidated the architecture content into `PRD.md`, and this reference was not repointed.
- **Impact**: The document that defines the fixture format — the contract a contributor must match to add fixture types — points at a nonexistent normative spec. `tools/README.md:7` also references `library/fixtures.md`, which lives on the NAS mission directory rather than the repo, so neither pointer is resolvable from a clone.
- **Recommendation**: Repoint to `PRD.md` and name the actual section. If the fixture spec is genuinely normative, move it into the repo.
- **Principle**: Runnable; Contract Priority.

### [10] `E2E_NAS_OTP_2` is read by code but missing from the variable table
- **Severity**: P2
- **Location**: `docs/OPERATIONS.md:186-192` vs `web/e2e/helpers.ts:49`
- **Evidence**:
  - *Doc Claim*: the E2E table lists `E2E_WEB_URL`, `E2E_NAS_ACCOUNT`, `E2E_NAS_PASSWORD`, `E2E_NAS_OTP`, `E2E_NAS_ACCOUNT_2`, `E2E_NAS_PASSWORD_2`, `E2E_CHROME_PATH`.
  - *Code Reality*: `web/e2e/helpers.ts:49` reads `process.env.E2E_NAS_OTP_2` for the second account:
    ```ts
    const otp = process.env.E2E_NAS_OTP_2
    return { account, password, ...(otp !== undefined && otp !== '' ? { otp } : {}) }
    ```
  - *Full env set in code*: `E2E_CHROME_PATH`, `E2E_NAS_ACCOUNT`, `E2E_NAS_ACCOUNT_2`, `E2E_NAS_OTP`, `E2E_NAS_OTP_2`, `E2E_NAS_PASSWORD`, `E2E_NAS_PASSWORD_2`, `E2E_WEB_URL` — eight read, seven documented.
- **Impact**: The account-switch journey is the one E2E path needing a *second* 2FA-enabled account. A user whose second account enforces TOTP has no documented way to supply its code, and the skip at `session.e2e.spec.ts:44` fires with a message naming only the account and password.
- **Recommendation**: Add the `E2E_NAS_OTP_2` row, mirroring the existing `E2E_NAS_OTP` description.
- **Principle**: Code as Truth.

### [11] Two `SPN_*` variables are absent from the operations reference
- **Severity**: P2
- **Location**: `docs/OPERATIONS.md:102-118` (env table) vs `tools/src/perf/cdp.ts:33`, `tools/src/perf/session.ts:38,72`
- **Evidence**:
  - *Code Reality*: `SPN_PERF_CHROME` overrides the Chrome binary; `SPN_SESSION_COOKIE` reuses an authorized campaign session across perf subcommands. Both are documented only in `tools/src/perf/README.md:10,12`, a file the env table never points to.
  - *Gap*: the operations env table claims to be the configuration reference for PRD §8.5 and omits two variables that the same repo reads.
- **Impact**: `SPN_SESSION_COOKIE` carries a live gateway session cookie. A variable that transports an authentication artifact should not live only in a sub-package README, especially given the project's own lockout discipline.
- **Recommendation**: Add both to the table, cross-referencing `tools/src/perf/README.md`, and note that `SPN_SESSION_COOKIE` is a credential.
- **Principle**: Security by Default; Code as Truth.

### [12] Every performance-budget artifact cited in `docs/PERF.md` is absent from the repository
- **Severity**: P2
- **Location**: `docs/PERF.md:16,81,119,137,151,172,220,263,277,299,353`
- **Evidence**:
  - *Doc Claim*: `docs/PERF.md:14-16` — "every number below is a **run executed at validation time (2026-09-09)** against the real NAS, recorded verbatim from the runner's JSON artifacts in `/tmp/spn-perf-artifacts/`." Individual budgets cite `first-screen.json`, `filter.json`, `bundle.json`, `lightbox-heap.json`, `axis-jump.json`, `scroll-<ts>.json`, `thumb-reentry-<ts>.json`, `drag-frugal-<ts>.json`, `interleave-<ts>.json`.
  - *Code Reality*: `ls /tmp/spn-perf-artifacts/` → *No such file or directory*. A repo-wide search for each cited filename returns nothing:
    ```
    validation-state.json  NOT FOUND     first-screen.json   NOT FOUND
    bundle.json            NOT FOUND     lightbox-heap.json  NOT FOUND
    axis-jump.json         NOT FOUND     filter.json         NOT FOUND
    ```
    The four JSON files that *are* tracked (`docs/performance/{browser-smoke,checkpoint-profile,gateway-live,recent-queries}-2026-09-27.json`) belong to the 2026-09-27 work, not the 2026-09-09 budget runs.
- **Impact**: All 13 §1.1 budget results in `PERF.md` are unauditable from a clone. The document is nonetheless the canonical evidence target that `docs/OPERATIONS.md:236-238` and `PERFORMANCE-IMPLEMENTATION.md` both direct readers to. The filenames are also bare, with no directory component, so they are unresolvable even in principle.
- **Recommendation**: Either commit the artifacts under `docs/performance/` and use repo-relative paths, or state plainly in the header that the raw data was not retained and only the summary table survives. The current wording implies recoverability that does not exist.
- **Principle**: Evidence-Based; User Promise First.

### [13] The "18-assertion built-app smoke" is cited as evidence by two docs but has no runnable command
- **Severity**: P2
- **Location**: `docs/PERFORMANCE-IMPLEMENTATION.md:25`, `docs/PERFORMANCE-RECENT-QUERIES.md:30`
- **Evidence**:
  - *Doc Claim*: "The built-app browser smoke passed 18 assertions" / "The existing built-app smoke also passed all 18 assertions", offered as validation for both performance tranches.
  - *Code Reality*: no npm script in any of the four manifests references a smoke test — `grep -rn "smoke" package.json */package.json` → *NO npm script references smoke*. `docs/OPERATIONS.md` documents no invocation. The only tracked smoke spec, `web/e2e/smoke.e2e.spec.ts`, is the credential-gated live-NAS Playwright suite (`smoke.e2e.spec.ts:10` skips without `E2E_NAS_ACCOUNT`) and is a different thing from the "built-app" smoke, which is described as using *"intercepted frontend DTO fixtures"* with no NAS login.
- **Impact**: A load-bearing validation claim — the basis for declaring both performance tranches verified — cannot be reproduced by anyone, including the author. The distinction between a fixture-driven built-app smoke and the live-NAS `smoke.e2e.spec.ts` of the same name is not drawn anywhere, which invites the reader to assume the tracked spec produces the 18 assertions. It cannot: it skips without credentials.
- **Recommendation**: Add a `test:smoke` script (or document the exact invocation) and disambiguate the two artifacts by name.
- **Principle**: Runnable; Evidence-Based.

### [14] `docs/PERFORMANCE-PLAN.md` is written in the future tense about merged work
- **Severity**: P2
- **Location**: `docs/PERFORMANCE-PLAN.md:3,10,13` vs `main` @ `0545334`
- **Evidence**:
  - *Doc Claim*: line 3 — "Reviewed 2026-09-27 against the current working tree at base commit `969d32a`, including uncommitted changes. This is a code review and implementation plan…". Line 13 — "**71 existing tests passed**". Line 10 — "JS 80.71 kB gzip + CSS 3.38 kB gzip = **84.09 kB**".
  - *Code Reality*: `969d32a` is three commits behind `HEAD`; the plan's proposals were subsequently implemented in `9e5fe55` ("Improve browsing performance and preserve current UX work") and `d20f87c` ("Reuse bounded recent queries…"). Current facts: 765 unit tests (not 71), and the build reports 84.38 kB JS + 3.38 kB CSS (not 80.71 + 3.38). `PERFORMANCE-RECENT-QUERIES.md:3` confirms the plan's first experiment is now "Implemented".
- **Impact**: The document reads as the current engineering plan and is the first link from `docs/PERF.md:4`. A reader picks it up expecting to plan the next tranche and instead re-reads a review of code that has already changed, with test and size figures that no longer hold. Its conclusions are also now partly self-refuting: line 15 calls the "software improvements are exhausted" conclusion "too broad", yet the largest such improvements have since shipped.
- **Recommendation**: Add a status header — "Superseded: the first experiment shipped in `d20f87c`; remaining items still open" — and refresh or clearly date the figures, as `PERF.md:3-11` already does well.
- **Principle**: Code as Truth.

### [15] The README's performance claim omits a formally missed budget
- **Severity**: P2
- **Location**: `README.md:3-6` vs `docs/ACCEPTANCE.md:37,74-84`
- **Evidence**:
  - *Doc Claim*: "it stays responsive on large libraries — it has been developed and measured against a seeded library of 20,000+ photos."
  - *Code Reality*: `docs/ACCEPTANCE.md:37` records timeline first screen at **1681/1637/1684 + 1551/1614/1679 ms against a ≤1.5 s budget** — a miss. Lines 74-84 are unusually emphatic that this must not be reframed:
    > "the budget is unreachable on this DS420j at any software fix. **D34** … keeps the 1.5 s values as target-hardware budgets and records the DS420j deviation as accepted; both assertions are closed on that record — **NOT re-labelled as passes**."
    The same applies to VAL-PERF-006 (axis jump, 1579/1902 ms).
- **Impact**: "Measured against 20,000+ photos" invites the reading that the performance budget was met. It was not, on the only hardware ever validated, and the project recorded that miss deliberately and emphatically. A self-hoster on a DS420j or slower should know first screen lands at ~1.6-1.7 s, not 1.5 s.
- **Recommendation**: Add one honest sentence: first screen measures ~1.6-1.7 s on the reference DS420j against a 1.5 s target; the residual is a single serial NAS `Item list` round trip that no software change removes. This is more credible than silence, and matches the project's own standard.
- **Principle**: Evidence-Based; Security by Default (honesty about limits).

### [16] The README never names the hardware every measurement came from
- **Severity**: P2
- **Location**: `README.md:60-70` (Requirements) vs `docs/ACCEPTANCE.md:30-31`
- **Evidence**:
  - *Doc Claim*: Requirements lists a NAS with Synology Photos, a DSM account, and Docker. No hardware, model, or DSM version.
  - *Code Reality*: `docs/ACCEPTANCE.md:30-31` — "**NAS model**: **Synology DS420j** — user-supplied", "**DSM / Photos version**: **DSM 7.4.1-90080**". `docs/PERF.md:20` — "**Library:** 20,066 items … sm thumbnails ready". `API_MAP.md:18` dates the probe run to a single DSM build. `PRD.md` budgets are written as "target-hardware values" (`ACCEPTANCE.md:81`).
- **Impact**: Every performance number, every API behaviour observation, and both formally-accepted deviations are specific to a 4-bay 2018 ARM NAS on DSM 7.4.1. A reader on a modern x86 NAS has no way to calibrate expectations, and a reader on slower hardware gets no warning — while several documented behaviours (album filtering withdrawn, video transcode fallback) are explicitly properties of *this* DSM build.
- **Recommendation**: State the validated reference in Requirements or a short "Tested on" line, and note that DSM-version-specific behaviour is called out in Known limitations.
- **Principle**: Evidence-Based.

### [17] Two pending acceptance assertions surface nowhere user-facing
- **Severity**: P2
- **Location**: `docs/ACCEPTANCE.md:65,70,72` vs `README.md:104-116`
- **Evidence**:
  - *Code Reality*: the roll-up totals **244 passed, 2 pending**:
    - `FLT` — "VAL-FLT-014's tag-year-tag leg **unassertable on this fixture** (no DSM auto year-tags — honest empty) … Deferred to user validation (§d #7) — NOT flipped"
    - `CROSS` — "VAL-CROSS-007 needs a real photo import into the production library — deferred to user validation (§d #8) — NOT flipped"
  - *Doc gap*: the README's "Search and filters" bullet states flatly that filters "combine"; Known limitations does not mention the tag/year intersection path.
- **Impact**: Both are honest fixture limitations rather than product defects, and both are the kind of thing that gets discovered by a user with a real library — which is exactly this deployment. The README neither confirms nor flags them.
- **Recommendation**: Add one line to Known limitations noting the tag-plus-year intersection path is unverified on synthetic data and worth a manual check on a real library. (Per your earlier instruction, frame it as untested rather than unproven.)
- **Principle**: Evidence-Based.

### [18] The copy-paste `.env.nas` template defaults to a URL most DSM installs cannot use
- **Severity**: P2
- **Location**: `.env.nas.example:5` vs `gateway/src/config.ts:11,85`
- **Evidence**:
  - *Doc Claim*: `.env.nas.example:5` — `NAS_URL=http://192.168.1.10:5000`. `docs/OPERATIONS.md:130` now offers both forms, and `README.md:86-89` explains the distinction.
  - *Code Reality*: the gateway's own two user-facing strings use the *other* form — `config.ts:11` (`/** NAS base URL, e.g. https://192.168.1.10:5001 */`) and the startup error at `config.ts:85` (`NAS_URL is required (PRD §8.5), e.g. https://192.168.1.10:5001`).
- **Impact**: The file every setup path tells users to copy ships a default that fails against a stock DSM install (HTTPS on 5001), and the error message the user then sees names a *different* URL than the template they edited. The README mitigates this well; the template still contradicts both the error text and the DSM default.
- **Recommendation**: Change the template to `NAS_URL=https://192.168.1.10:5001` with a comment pointing at `NAS_TLS_INSECURE`, matching `config.ts` and the DSM default.
- **Principle**: Terminology Alignment; User Promise First.

### [19] `docs/DELIVERY-AUDIT-2026-09-10.md` describes an nginx example that no longer exists
- **Severity**: P2
- **Location**: `docs/DELIVERY-AUDIT-2026-09-10.md:196` vs `docs/OPERATIONS.md:168`
- **Evidence**:
  - *Doc Claim* (audit, 2026-09-10): "README's nginx example exposes only `location /synphoneo/` and strips that prefix when forwarding … so the example alone cannot serve the application correctly."
  - *Code Reality*: the current example is `location /` — root-path, with the comment "Serve SynPhoNeo at the site root (container on 127.0.0.1:3180)" and a note that subpath hosting is unsupported (`OPERATIONS.md:180-182`).
- **Impact**: The finding was real and was fixed; the audit is a point-in-time record and should not be rewritten. But it now describes a "README" that no longer contains that text, and the README it once lived in has been split, so a reader following the audit's cross-references finds nothing to check.
- **Recommendation**: Add a one-line resolution note to the audit — "Resolved after this audit: the example was changed to root-path `location /`; see `OPERATIONS.md`." Preserves the record while removing the dead cross-reference.
- **Principle**: Terminology Alignment.

### [20] The documented NAS concurrency model omits the queue depth that produces the 503 users actually hit
- **Severity**: P2
- **Location**: `docs/OPERATIONS.md:133-134`, `README.md:263` vs `gateway/src/semaphores.ts:5,15,33,65`
- **Evidence**:
  - *Doc Claim*: `THUMB_CONCURRENCY` (default 8) and `LIST_CONCURRENCY` (default 2) are documented as "Max in-flight gateway→NAS calls". The README's troubleshooting entry for 当前请求过多 says only: "The NAS is catching up. Wait a few seconds and retry; it clears on its own."
  - *Code Reality*: in-flight limits are only half the mechanism. A FIFO queue of **200** waiting requests sits in front of them (`semaphores.ts:15` `maxQueue = 200`, `:65` constructor default, `:33` `if (this.queue.length >= this.maxQueue) throw new QueueOverflowError()`). The 64-connection undici pool is a further undocumented ceiling (`client.ts:543`).
- **Impact**: A user who sees 当前请求过多 is told to wait, with no indication that a deliberate `THUMB_CONCURRENCY`/`LIST_CONCURRENCY` increase can *cause* the 503 by filling the 200-slot queue faster than the NAS drains it. That is exactly the tuning a power user attempts first, and the docs invite it without warning.
- **Recommendation**: Document the 200-deep queue and the 64-connection pool, and note in the troubleshooting entry that raising the concurrency knobs can worsen queue overflow on a slow NAS.
- **Principle**: Code as Truth.

### [21] No documented path to a prebuilt image, on a platform whose primary audience cannot build one
- **Severity**: P2
- **Location**: `README.md:60-70,76-80`
- **Evidence**:
  - *Doc Claim*: Requirements offers "**Docker** on the machine that will run the app — typically the NAS itself (Container Manager), a Mac, a Linux box, or a Raspberry Pi". Quick start step 1 is "From a checkout of this repository: `docker build -t synphoneo:latest .`". Project status adds "Not yet published to a registry — build the image yourself as shown above."
  - *Code Reality*: the `Dockerfile` is a source build — it copies `package.json`, the three workspace manifests, and `pnpm-lock.yaml`, runs `pnpm install --frozen-lockfile`, then `COPY . .` and `pnpm -r build`. There is no release/publish workflow: `git ls-files | grep -E '\.github|\.yaml$'` returns no CI or publish pipeline.
- **Impact**: A Synology owner following the README on the NAS itself must clone the repository onto the NAS and run a multi-stage Node 22 + pnpm 11 + TypeScript build on the same low-power hardware that will then serve the app — the opposite of the intended deployment. The README names Container Manager first, which is the case with the least guidance.
- **Recommendation**: Either publish an image and document `docker pull`, or state plainly in Requirements that the image must be built on a machine with the source tree and then loaded onto the NAS (`docker save` / `docker load`), noting the build is not NAS-friendly.
- **Principle**: User Promise First.

### [22] Three different documented invocations for one command
- **Severity**: P2
- **Location**: `docs/OPERATIONS.md:242` vs `tools/src/perf/README.md:12`
- **Evidence**:
  - *Doc Claim*: `OPERATIONS.md:242` — `pnpm --filter synphoneo-tools test:perf-browser`. `tools/src/perf/README.md:12` — "Run the browser probes explicitly with `pnpm run test:perf-browser` from `tools` (or `pnpm --dir tools run test:perf-browser` from the repository root)."
  - *Code Reality*: the script exists as `test:perf-browser` in `tools/package.json:18`; the root manifest has no such script, so the workspace-wide `pnpm test:perf-browser` a reader might infer does not exist. All three documented forms do resolve, but nothing reconciles them or states that a root-level invocation requires `--filter` or `--dir`.
- **Impact**: A reader in the repo root who types `pnpm test:perf-browser` — the pattern that works for `pnpm test`, `pnpm build`, and `pnpm lint` — gets a failure, because those root scripts exist but this one does not. The asymmetry is undocumented.
- **Recommendation**: Standardise on the `--filter` form and add a root-level `"test:perf-browser"` passthrough script, matching the existing root `test:integration` precedent.
- **Principle**: Runnable; Terminology Alignment.

---

## P3 — Typos, broken links, formatting, precision

### [23] README keyboard table omits the `i` shortcut
- **Severity**: P3
- **Location**: `README.md:151-156` vs `web/src/features/lightbox/Lightbox.tsx:239`, `PRD.md:252`
- **Evidence**:
  - *Doc Claim*: the README lists `/`, `Esc`, `←` `→`, `Space`.
  - *Code Reality*: `Lightbox.tsx` handles `ArrowLeft`, `ArrowRight`, `' '`/`Space`, and `'I'`. `PRD.md:252` documents "`i` 显示/隐藏 EXIF 行" and `docs/VISUAL-QA.md:91` states "`i` toggles it".
  - *Credit where due*: the README correctly scopes the arrows to the lightbox rather than implying grid navigation, which `IMPLEMENTATION-STATUS.md` records as deferred.
- **Impact**: A documented, implemented shortcut is missing from the one place a new user looks for shortcuts.
- **Recommendation**: Add `i` — "Show/hide the EXIF line (in the lightbox)".
- **Principle**: Code as Truth.

### [24] `PRD.md` §7.8 omits three implemented key bindings
- **Severity**: P3
- **Location**: `PRD.md:403-407` vs `web/src/app/TopBar.tsx:103`, `web/src/features/filters/popover.tsx`, `web/src/features/lightbox/Lightbox.tsx:236`
- **Evidence**:
  - *Doc Claim*: §7.8 lists global `/` and `Esc`; lightbox `←` `→` `Esc` `i`.
  - *Code Reality*: additionally implemented — `Enter` commits the keyword (`TopBar.tsx:103`), `Space` toggles slideshow play/pause (`Lightbox.tsx:236`), `ArrowDown` moves within a popover list (`filters/popover.tsx`). The slideshow section of the old README documented Space, but §7.8 — the normative keyboard spec — never did.
- **Impact**: The keyboard spec is the contract a reviewer checks UI work against, and it is behind the implementation. Space in particular is a user-visible feature (slideshow) absent from the spec that governs key handling.
- **Recommendation**: Add the three bindings to §7.8.
- **Principle**: Contract Priority.

### [25] Grid arrow-key navigation is P1 in the PRD and Deferred in status
- **Severity**: P3
- **Location**: `PRD.md:407` vs `docs/IMPLEMENTATION-STATUS.md`
- **Evidence**:
  - *Doc Claim*: `PRD.md:407` — "网格方向键导航是 P1" (grid arrow-key navigation is P1).
  - *Code Reality*: `IMPLEMENTATION-STATUS.md` — "Grid directional keyboard navigation | Deferred | Lightbox arrow navigation is implemented; it is not grid navigation."
- **Impact**: If P1 denotes a committed tier, a P1 item is deferred with no recorded rationale or re-scoping, and the PRD still carries it as planned. `IMPLEMENTATION-STATUS.md` does the honest work of recording the deferral, but the PRD is never updated to match, so the two documents disagree about what is owed.
- **Recommendation**: Annotate `PRD.md:407` as deferred with a pointer to `IMPLEMENTATION-STATUS.md`, as `PRD.md:642` (D32) already does for other scope changes.
- **Principle**: Terminology Alignment.

### [26] `docs/OPERATIONS.md` references a deleted file, and its empty directory survives
- **Severity**: P3
- **Location**: `docs/OPERATIONS.md:47-48` vs `web/test/integration/`
- **Evidence**:
  - *Doc Claim*: "It supersedes the former placeholder `web/test/integration/smoke.spec.ts`."
  - *Code Reality*: `ls web/test/integration/smoke.spec.ts` → *No such file or directory*. The directory `web/test/integration/` exists but is **empty** (git cannot track empty directories, so it survives only in the working tree). `web/vitest.config.ts:3` confirms the relocation: "Browser integration coverage lives in web/e2e (Playwright)."
- **Impact**: Minor, and the sentence is honest history. Two nits: the path reads as a live file reference, and the orphaned empty directory is a trap for the next person who adds a file there expecting it to be picked up — no vitest project includes `test/integration/**` for the web package.
- **Recommendation**: Keep the historical sentence but mark it as history ("the former placeholder, since removed"), and delete the empty `web/test/integration/` directory.
- **Principle**: Terminology Alignment.

### [27] Four different bundle sizes are documented, none of them the shipped size
- **Severity**: P3
- **Location**: `docs/ACCEPTANCE.md:45`, `docs/PERFORMANCE-PLAN.md:10`, `docs/PERFORMANCE-RECENT-QUERIES.md:30` vs measured build
- **Evidence**:
  | Source | Figure |
  |---|---|
  | `ACCEPTANCE.md:45` | "Vite reports 79.94 kB JS + 3.23 kB CSS = 83.17 kB gzip" (2026-09-25) |
  | `PERFORMANCE-PLAN.md:10` | "JS 80.71 kB gzip + CSS 3.38 kB gzip = **84.09 kB**" |
  | `PERFORMANCE-RECENT-QUERIES.md:30` | "The compressed JS/CSS estimate is 87.76 kB" |
  | *This audit, current build* | Vite reports **84.38 + 3.38 = 87.76 kB** |
  | *This audit, actual `.gz` sidecars served* | 83,508 + 3,380 = **86,888 B = 86.89 kB** |
  | *This audit, `.br` sidecars served* | 71,932 + 2,960 = **74,892 B = 74.89 kB** |
  - Note `PERFORMANCE-RECENT-QUERIES.md:18` correctly pins the current asset hash (`index-CrBCmvrB.js`, matching this build), and its 87.76 kB matches Vite's report exactly — so that document is current and precise about what it measured.
- **Impact**: Four numbers for one quantity, with no cross-referencing. More substantively, 87.76 kB is *Vite's in-memory gzip estimate*; the bytes actually served are the sidecars written by the custom `precompressedAssets` plugin using Node's `gzip` defaults, which come out ~872 B smaller — and Brotli, which the gateway prefers when offered, is 74.89 kB. A reader budgeting transfer size is reading the wrong number.
- **Recommendation**: Have each doc state which quantity it reports. One line in `OPERATIONS.md` noting that the gateway serves the `.gz`/`.br` sidecars (and prefers Brotli) with their real sizes would resolve the whole cluster.
- **Principle**: Code as Truth.

### [28] `docs/OPERATIONS.md` documents `NODE_ENV` in prose but omits it from the table
- **Severity**: P3
- **Location**: `docs/OPERATIONS.md:110,120-123` vs `gateway/src/config.ts:89`
- **Evidence**:
  - *Doc Reality*: `SESSION_SECRET` is annotated "**Required when `NODE_ENV=production`**" and the Docker section notes the image sets it — but `NODE_ENV` has no row, despite gating a hard startup failure:
    ```ts
    if (env.NODE_ENV === 'production' && !sessionSecret) {
      throw new Error('SESSION_SECRET is required when NODE_ENV=production (PRD §8.5)')
    }
    ```
  - *Related*: `BUCKET_TTL`, `SESSION_TTL` and `SESSION_MAX` are likewise relegated to a prose sentence (`OPERATIONS.md:145-147`) while every other knob has a table row, so the table is not a complete reference despite presenting as one.
- **Impact**: A user assembling an env list from the table alone cannot determine whether `SESSION_SECRET` is mandatory, because the variable that decides it is missing from the table.
- **Recommendation**: Add a `NODE_ENV` row and move `BUCKET_TTL` / `SESSION_TTL` / `SESSION_MAX` into the table with their verified defaults (30 s, 86 400 s, 1000).
- **Principle**: Code as Truth.

### [29] `tools/README.md` double-specifies `--project unit`
- **Severity**: P3
- **Location**: `tools/README.md:131-132` vs `tools/package.json`
- **Evidence**:
  - *Doc Claim*: `pnpm --filter synphoneo-tools test -- --project unit` and `-- --project integration`.
  - *Code Reality*: `tools/package.json` defines `"test": "vitest run --project unit"`, so `--project unit` is already bound. Passing it again yields `vitest run --project unit --project unit`. The integration line is more seriously wrong: `test:integration` is a **separate script** (`vitest run --project integration`), so the documented form runs the *unit* project with a duplicated flag rather than the integration suite.
- **Impact**: A user following the second command believes they are running live-NAS integration tests and instead re-runs unit tests. On a machine with no NAS this looks like a pass.
- **Recommendation**: Replace with the real script names: `pnpm --filter synphoneo-tools test` and `pnpm --filter synphoneo-tools test:integration` (matching `docs/OPERATIONS.md:34-35`).
- **Principle**: Runnable.

### [30] The config file the gateway reads has no documented credential requirement
- **Severity**: P3
- **Location**: `gateway/src/config.ts:82-93` vs `docs/OPERATIONS.md:59-64`
- **Evidence**:
  - *Code Reality*: the gateway's startup validation is exactly two checks — `NAS_URL` required, and `SESSION_SECRET` (or `SESSION_SECRET_FILE`) required when `NODE_ENV=production` or when `SESSION_STORE_FILE` is set. `NAS_ACCOUNT` / `NAS_PASSWORD` / `NAS_TOTP_SECRET` are never read by `gateway/src` at all; they belong to `tools/src/config.ts`.
  - *Doc state*: `docs/OPERATIONS.md:59-64` now states this correctly after the split, but `.env.nas.example:8-16` still presents all five as fields to "fill in", and the file's own header says *"NAS connection for M0 probes, development, and end-to-end validation"* — accurate, but a user arriving from the README's `cp .env.nas.example .env.nas` step fills in a password the gateway will never read.
- **Impact**: Low — over-collection of local credentials, not under-protection. Worth closing because the README's Docker path deliberately avoids credentials, and the two onboarding routes give opposite impressions.
- **Recommendation**: Split the template into a gateway section and a tools/test section, or comment the tools-only variables as such.
- **Principle**: Terminology Alignment.

---

## [Needs Evidence] — requires a deep-dive or environment this audit lacked

### [31] Docker quick start could not be executed
- **Severity**: Needs Evidence
- **Location**: `README.md:88-107`, `docs/OPERATIONS.md:100-124` vs `Dockerfile`
- **Evidence**:
  - *Audit limitation*: `docker info` → *docker unavailable* in this environment. The image was never built or run, so every claim in both Docker sections is verified by **static reading only**.
  - *Static review found consistent*: `ENV NODE_ENV=production`, `ENV WEB_DIST_DIR=/app/web/dist` (**absolute** — which is exactly why [01]/[02] never surfaced in the container path), `ENV PORT=3100`, `EXPOSE 3100`, a `HEALTHCHECK` against `/health`, `CMD ["node", "dist/main.js"]`, and `pnpm --filter synphoneo-gateway --prod deploy` for a pruned runtime. `.env.nas` is never copied. The README's `-p 3180:3180 -e PORT=3180` correctly overrides both the listen port and the published port together.
  - *Unverified*: that `pnpm install --frozen-lockfile` succeeds against the committed `pnpm-lock.yaml` in a clean `node:22-slim` (no `git` in the base image; `--frozen-lockfile` will fail if the lockfile is out of sync), and that the `--prod deploy --legacy` step still works on pnpm 11.1.0.
- **Impact**: The README's primary happy path is unverified. Given [01] and [02] both sat in the *non-Docker* path, Docker being sound is plausible but not established.
- **Recommendation**: Run `docker build -t synphoneo:latest .` plus the documented `docker run` on a Docker-capable host, and add a build badge or CI job so the lockfile/deploy steps stay honest.
- **Principle**: Evidence-Based.

### [32] Browser-test claims rest on suites that skip in default CI
- **Severity**: Needs Evidence
- **Location**: `docs/OPERATIONS.md:50-52` vs `web/e2e/*.spec.ts`
- **Evidence**:
  - *Doc Claim*: "It needs the real gateway running behind the web server and a live NAS session, so every spec SKIPS when no credentials are present — the default `pnpm test` stays credential-free (CI-safe)."
  - *Verified*: all six spec files carry `test.skip(credentials() === null, …)` — `auth:9`, `filters:10`, `session:10`, `shared-space:11`, `smoke:10`, `space-isolation:45`. The worker-scoped login fixture exists (`web/e2e/fixtures.ts:37` `{ scope: 'worker' }`). The claim as written is accurate.
  - *Unverified gap*: `space-isolation.e2e.spec.ts:66` adds a second skip — `test.skip(!populated, 'the NAS serves no folder items right now (synthetic library mid-reindex) — nothing to regress against')`. This is a **content-dependent** skip that the docs do not mention. With no CI pipeline in the repo (see [21]) and no credentials in any automated environment, the practical consequence is that the entire E2E suite reports green while executing nothing.
- **Impact**: "CI-safe" reads as "coverage exists and passes." In reality a credential-less run is 100% skipped, and a credentialed run on a reindexing library silently skips the folder regression too. Neither is discoverable from the docs.
- **Recommendation**: State that a credential-less `test:e2e` run is a no-op rather than a pass, and document the `populated` precondition. If CI is added, surface skip counts so an all-skipped run cannot read as green.
- **Principle**: User Promise First; Evidence-Based.

### [33] `docs/ACCEPTANCE.md` bundle figure predates a dependency-visible build
- **Severity**: Needs Evidence
- **Location**: `docs/ACCEPTANCE.md:45` vs current build
- **Evidence**:
  - *Doc Claim*: "2026-09-25 working-tree build: Vite reports 79.94 kB JS + 3.23 kB CSS = 83.17 kB gzip", offered as the cross-check satisfying the `首包 gzip < 300KB` budget (VAL-PERF-009).
  - *Current measurement*: 84.38 kB JS + 3.38 kB CSS = 87.76 kB, and `web/dist/index.html` references `index-CrBCmvrB.js` — the same asset hash `PERFORMANCE-RECENT-QUERIES.md:18` records, i.e. the current build is the one that tranche measured, not the 2026-09-25 one. The CSS delta (3.23 → 3.38 kB) suggests dependency or token changes between the two.
  - *Why evidence is needed*: the budget verdict (PASS, both totals far below 300 KB) holds under either figure, so nothing user-facing is at risk. Confirming what moved the 4.4 kB — and whether `pnpm-lock.yaml` drifted — needs a dependency diff this audit did not run.
- **Impact**: Low. Recorded so the figure is not mistaken for a current measurement in a future budget review.
- **Recommendation**: Date-stamp the figure to its commit, as `PERF.md:3-11` does for the historical set.
- **Principle**: Evidence-Based.

---

## Verified Accurate (no action)

Recorded so the next reviewer does not re-audit them. Each was checked and holds:

| Claim | Location | Verification |
|---|---|---|
| All env-var defaults (PORT 3100, THUMB_CONCURRENCY 8, LIST_CONCURRENCY 2, THUMB_CACHE_MB 64, FACET_TTL 600, BUCKET_TTL 30, SESSION_TTL 86400, SESSION_MAX 1000, NAS_TLS_INSECURE false) | `OPERATIONS.md:130-147` | Exact match to `config.ts:95-115` |
| `NAS_URL` and `SESSION_SECRET` fail fast with named errors | `OPERATIONS.md:127-129` | `config.ts:85,90` |
| Session persistence paths `.fixtures/sessions.enc`, `.fixtures/dev-session-secret` | `OPERATIONS.md:243` | `main.ts:9-10` |
| Read-only allowlist enforced before any transport byte | `README.md:266-267` | `client.ts:282` — single choke point; and `whitelist.ts:9-32` contains no write methods |
| `HttpOnly` on the session cookie; no `Secure` attribute | `README.md:247` | `sessions.ts:193-194`; no `Secure` in any code path |
| Password/sid/OTP never logged | `OPERATIONS.md:225` | `log.ts:18-24` redact paths, `log.ts:41-45` sanitizer |
| `SameSite=Lax`, `Path=/` | (undocumented) | `sessions.ts:193` |
| 30-day remember-device lifetime | `README.md:180`, `OPERATIONS.md:225` | `sessions.ts:21` `30*24*60*60` |
| All 12 documented `/api/*` routes exist | `PRD.md:8.3` | Route table matches exactly; no phantom or missing endpoint |
| Dev ports 3100/3101 and `/api` + `/health` proxy | `README.md`, `OPERATIONS.md:26-29` | `vite.config.ts:39-58` reads `process.env.PORT`, defaults 3101, proxies both paths to 3100 |
| Integration suites serialized across packages | `OPERATIONS.md:34` | `vitest.config.ts` `fileParallelism:false` in both packages; root script uses `&&` |
| Every E2E spec skips without credentials | `OPERATIONS.md:50-52` | All six spec files (see [32] for the extra content-dependent skip) |
| Login error copy table | `OPERATIONS.md:191-224` | Verbatim against `errors.ts:38-46,56-83` |
| Subpath hosting unsupported | `OPERATIONS.md:180-182` | `vite.config.ts` sets no `base`; `server.ts:224-238` SPA fallback is root-scoped |
| Immutable caching for hashed assets, revalidatable HTML | `OPERATIONS.md:245` | `server.ts:141-143`; confirmed on a live boot (`max-age=31536000, immutable` + `content-encoding: gzip`) |
| gzip + Brotli sidecars emitted by the build | `OPERATIONS.md:240-241` | `web/dist/assets/` contains `.gz` and `.br` for both JS and CSS |
| All VISUAL-QA copy and tokens | `docs/VISUAL-QA.md:74-96` | All six quoted strings and all six CSS custom properties found in `web/src` |
| VISUAL-QA regression pins live in `space-isolation.e2e.spec.ts` | `docs/VISUAL-QA.md:123` | File exists |
| Rating filter wired end to end | `README.md:189-191` | `officialFilter.ts:160` sets `params.rating`; `RATING_VALUES = [1..5]`; gated on `hasRating` (`facets.ts:84`) |
| No focal-length / aperture / shutter / ISO filter fields | `README.md:189-191` | `officialFilter.ts:95-110` is the complete filter surface; EXIF is display-only via `GET /api/exif/:id` |
| `itemType` present in API, absent from UI | `README.md:192-193` | Present in `types.ts:67` and `engine.ts:91`; no UI control sets it |
| 相册 chip hidden when the facet key is absent | `README.md:167`, `VISUAL-QA.md:82` | `ChipBar.tsx:56-58` returns false on a missing key |
| Docker never bakes `.env.nas` in | `OPERATIONS.md:127` | `Dockerfile` copies only manifests then sources; no `.env.nas` in any `COPY` |
| 409 web unit tests | `PERFORMANCE-RECENT-QUERIES.md:30` | Exact match — verified 409 |
| Current asset hash `index-CrBCmvrB.js` | `PERFORMANCE-RECENT-QUERIES.md:18` | Exact match to this build |
| 87.76 kB figure | `PERFORMANCE-RECENT-QUERIES.md:30` | Matches Vite's report exactly (see [27] for the sidecar nuance) |
| `PERF.md` historical-results warning | `PERF.md:3-11` | Present and correctly scoped |
| No XSS sinks in the web app | (security review) | Zero `dangerouslySetInnerHTML` / `innerHTML` in `web/src`, `gateway/src`; React auto-escaping only |
| `tools` CLI scripts and flags | `tools/README.md` | All 9 scripts exist; `generate` flags verified at `generate.ts:54-63` |

---

## Audit Verdict

- **Result**: **FAIL** — for the documentation set as a whole, on two counts. The user-facing entry point is sound and materially improved, but `docs/OPERATIONS.md` contains a command that silently does not work ([01], [02]), and the PRD's security contract disagrees with the implementation ([03]).

  Narrowed by audience, the picture is more useful than the single verdict suggests:
  - **`README.md` (user-facing): CONDITIONAL PASS.** No P0/P1. Every technical claim I tested held. Needs [15], [16], [17], [21] for honesty about measured limits and validated hardware, and [04]/[05] for the cookie disclosures.
  - **`docs/OPERATIONS.md` (operator/developer): FAIL.** [01] and [02] are run-blocking and were reproduced by execution. [06], [10], [11], [20], [28] are reference gaps.
  - **`PRD.md` (contract): FAIL on §8.2.** [03] and [07] — the declared closed whitelist set is not the enforced one.
  - **`docs/` performance set: FAIL on evidence integrity.** [12], [13], [14] — the numbers are not reproducible and one has no runnable command; [08] and [27] are stale figures.
  - **`docs/VISUAL-QA.md`, `docs/IMPLEMENTATION-STATUS.md`, `tools/src/perf/README.md`: PASS.** Accurate, well-hedged, and internally consistent.

- **Stats**: P0: 0, P1: 5, P2: 17, P3: 8, Needs Evidence: 3 — **33 findings**

- **Priority**:
  1. **[01] + [02] together** — one `resolve()` in `server.ts:133` fixes both, and a warning log for the "set but missing" branch prevents the silent-404 class entirely. Highest value per line changed in this audit.
  2. **[03] + [07] together** — delete the five dead whitelist entries. Shrinks attack surface *and* makes `PRD.md:464`'s invariant true. Same reasoning as #1: a code fix resolves a doc defect and a security-hygiene defect at once.
  3. **[15] + [16]** — the README's performance framing currently reads as a met budget when `ACCEPTANCE.md:74-84` records a deliberate, emphatic miss on the only validated hardware. Given the project's own standard ("NOT re-labelled as passes"), this is the finding most inconsistent with how this repo otherwise treats its own evidence.
  4. **[12] + [13]** — the evidence base for both performance tranches is unreproducible. Not user-facing, but it is the substrate the acceptance story rests on.
  5. **[04] + [05]** — cookie disclosure and the missing revoke path. Not exploitable as written; both are undisclosed-by-default and belong in the README's security section.

- **Side Effects**:
  - **[01]/[02]**: fixing `server.ts` changes runtime behaviour. Re-run the built-app smoke (which has no command — [13]) and the Docker path (which cannot run here — [31]) before merging. `WEB_DIST_DIR` becoming absolute-safe is backwards compatible; the new warning log is a new log line that log-parsing assertions may need to tolerate.
  - **[07]**: removing whitelist entries is a narrowing change, but if any integration test exercises `Browse.Diff` through the *gateway* rather than a probe, it will start returning 403. Verified no gateway route calls them, but `test/integration/` deserves a run.
  - **[04]/[05]**: documentation-only, no behavioural change. If a "forget this device" endpoint is added later, that is a new route and needs a PRD §8.3 entry and an `OPERATIONS.md` row.
  - **[15]/[16]/[17]**: README-only. Note that [15] cuts against the current marketing tone — if a faster first screen is the goal, the honest paragraph is also the strongest argument for the D34 hardware note, and a re-run on faster hardware would close it properly.
  - **[27]**: if the reported size is switched to the served sidecar figure, re-measure after any dependency change; the `performance/` evidence JSONs referenced in [12] would need regenerating to stay consistent.
  - **No screenshots, demos or changelogs** are affected by any finding. There is no changelog in the repository, and the README references none.
