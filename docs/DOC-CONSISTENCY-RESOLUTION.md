# Documentation consistency resolution — 2026-09-27

> **Historical record.** This document describes the web + gateway version, which was removed in `42a0cd5`. The `web/` and `gateway/` paths it names no longer exist; the app is now the native client in `client-nsh/`.

Reviewed [the original audit](../doc-consistent.md) against base `0545334`. Its findings are retained as a point-in-time external review, not adopted wholesale as current facts. This record states the accepted changes and qualifications.

## Resolved

- **01–02:** Operations now uses `WEB_DIST_DIR="$PWD/web/dist"`. The gateway normalizes relative paths against the process working directory before checking/serving them. An explicitly missing index logs `web.static.missing` and retains the existing API-only behavior. Normalization does not make an incorrect `../web/dist` location correct. Regression tests cover relative serving and the missing-index warning.
- **03/07:** Removed six unused runtime allowlist pairs: Item `list_basic_timeline_info` / `_with_filter`, Folder `get` / `count`, and Diff `get` / `get_version`. Research tools retain their own probe behavior. Tests reject all six for both Foto and FotoTeam before transport. PRD §8.2 now includes the used Item `get` and Timeline `get_with_filter` and removes unused runtime rows. The original finding miscounts its absent rows; unused internal permissions did not themselves establish an externally reachable arbitrary-method endpoint.
- **04–06:** Added the three-cookie inventory, explicit namespace-token authority boundary, remembered-device lifetime/logout behavior, and CA-file precedence. Forgetting the browser cookie is distinct from NAS-side revocation; no in-app forget-device control is claimed. A JS-readable cache namespace is intentional, not a session credential exposure.
- **08/14/27/33:** Kept the dated test counts and Vite estimates; added scope/supersession links. Actual compressed sidecar sizes are a separate quantity. No `pnpm-lock.yaml` diff exists from `969d32a` to the reviewed base, so dependency drift is not an established explanation.
- **09–11/28–30:** Replaced missing fixture-spec references with checked-in sources; corrected tools test commands; documented second-account OTP, performance credentials/browser override, runtime environment and persistence variables. Clarified tools-only credentials in `.env.nas.example`.
- **12:** Historical raw budget/mission files are unavailable in this checkout and not retained in Git; summaries remain explicitly historical. No raw evidence was recreated from summaries.
- **13:** Preserved the actual 18-assertion fixture runner as `web/test/performance/built-app-smoke.mjs`, removed machine-specific paths, added isolated temporary output and optional `E2E_CHROME_PATH`, and exposed `pnpm --filter synphoneo-web test:smoke`. Documented its separation from credential-gated live E2E.
- **19/23–26:** Added resolution notes to the old deployment/placeholder findings, removed the dead placeholder hyperlink, and aligned keyboard contracts and the grid-navigation deferral. Empty local directories are not Git content and require no repository change.
- **20:** Documented 200 waiting slots per semaphore, the aggregate media and long-transfer limits, and the 64-connection pool. Higher limits can overload a NAS; they do not inherently increase queue overflow.
- **21–22:** Added architecture-aware build/save/load guidance and standardized the measurement browser command. No registry publishing or unnecessary root script alias was introduced.
- **31–32:** Documented all-skipped E2E and content-dependent skip limitations. Docker CLI exists here but its daemon socket is unavailable; no new Docker build/runtime validation is claimed.

## Qualifications retained

- **15–17:** Added a dated reference-hardware link without presenting historical timings as current or claiming that software cannot improve them. The existing deferred validation checks stay in acceptance documentation; missing coverage is not listed as a known product defect.
- **18:** Kept both HTTP/5000 and HTTPS/5001 examples and instructed users to match their NAS configuration. The audit did not establish that one scheme fails on most installations.
- Secret resolution accepts either `SESSION_SECRET` or a persistent `SESSION_SECRET_FILE`. The entry point supplies file defaults, including in production; documentation/comments now reflect that behavior rather than claiming the variable itself is always mandatory. No secret-generation or authentication behavior changed.

## Validation of this resolution

- Workspace unit suites: **773 passed** — 60 tools, 304 gateway, 409 web.
- Workspace typecheck, lint, and production build: passed.
- Repository-owned built-app smoke: **18 assertions passed**, zero console/page errors, failed/external API calls, or login/logout calls; temporary browser/server closed.
- Compiled gateway, isolated injection: `./web/dist` and the absolute build path return HTML 200; incorrect `../web/dist` returns 404. The warning regression verifies that the latter no longer silently omits the UI. No live NAS/session was used for these checks.
- Build on Node v26.7.0: JS/CSS gzip sidecars total **86,801 B**; Brotli **74,892 B**; Vite reports **87.76 kB** gzip estimate. Asset names remain `index-CrBCmvrB.js` / `index-S5GNL3f5.css`. Compression output may vary with runtime versions; these byte counts are this run, not replacements for earlier measurements.
- Docker runtime and live-NAS E2E were not rerun. Existing local app/session processes were not restarted.
