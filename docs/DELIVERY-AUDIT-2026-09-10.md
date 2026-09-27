# Delivery audit and draft issues

Audit date: 2026-09-10. Baseline: commit `6dd79c4` plus the working tree present during review. Existing edits to `remember.ts`, `store.ts`, and `ChipBar.tsx` were included in the review and left untouched.

At the 2026-09-10 audit snapshot, the project was **not fully delivered against the original feature list**. Much of the personal-library browser was implemented and covered by unit tests. Album filtering was explicitly withdrawn, several P1 features were absent, shared-space media routing was incomplete, and several acceptance journeys remained unverified. The local instance could not fetch fresh data because its gateway was unavailable. See the follow-up status below for changes since that snapshot.

This document contains draft issues, proposed fixes, and acceptance checks. It does not implement fixes or publish issues.

## Follow-up status (2026-09-25)

The issue descriptions below preserve the 2026-09-10 review snapshot. Current
source status supersedes those proposals where noted here:

| Issue | Current status |
|---|---|
| 1. Running development gateway | Still unavailable: a fresh check found ports 3100 and 3101 closed. `.env.nas` exists, but the real gateway was not started because startup probes the configured NAS. |
| 2. Session/space cache isolation | Resolved in source and covered by synthetic-session tests. |
| 3. Shared media and EXIF routing | Resolved in source; real populated shared-space acceptance remains pending. |
| 4. Debounced filter dismissal | Resolved in source: ordinary dismissal flushes the pending selection. |
| 5. Stale/unknown timeline totals | Resolved: filter changes clear the prior layout and hide the total until new buckets arrive. |
| 6. Facet failures shown as empty results | Resolved: failures have a retry state; capability-dependent controls stay hidden until facets load. |
| 7. Persistent retry UI | Resolved in source and unit-tested: a scoped retry remains after the four-second toast expires and clears after matching data succeeds or the session/space changes. |
| 8. Filter-list and axis accessibility | Resolved in source and unit-tested: virtualized listbox keyboard navigation, named dialogs with Escape focus return, and a labeled keyboard-operable axis slider. Screen-reader acceptance remains pending. |
| 9. Acceptance-report reconciliation | Tracked docs now label the 2026-09-10/11 acceptance results as historical, distinguish the fresh build-size cross-check from the old cold-load measurement, and remove the supplied NAS/DSM details from deferred checklists. The `validation-state.json` referenced in the original issue is not present in this checkout, so its reported 104-pending count was not independently recomputed. |
| 10. Incomplete P1 scope | Resolved as a documentation mismatch: `IMPLEMENTATION-STATUS.md` labels implemented, deferred, withdrawn, and API-only features. Deferred features were not guessed into code. |
| 11. Density labels | Resolved in source and unit-tested: visible choices are 紧凑, 标准, and 宽松, with pixel sizes in their accessible names. |
| 12. Buffered media and missing byte ranges | Resolved in source with streamed media responses, range forwarding, and partial-response headers. Local HTTP/transport tests pass; NAS-specific range support and large-file playback still need acceptance. |
| 13. Subpath proxy example | Resolved in documentation by replacing it with a supported root-path HTTP example. Subpath hosting remains unsupported. |

Plain HTTP remains supported. Session cookies intentionally omit `Secure` for
that deployment mode; the README describes the plaintext credential/session
risk and limits the recommendation to a trusted LAN.

## Evidence and limits

| Evidence | Result |
|---|---|
| Existing Chrome tab at `http://localhost:3101/`, operated through native computer use | Initially displayed approximately 82,396 items and loaded thumbnails. Opening a photo, Right navigation, and Escape worked. Camera search returned models. Applying a camera filter and opening folders left placeholders; a failure toast appeared. |
| Reload of that tab | Blank content, approximately 0 items, failure toast, and an album button that had previously been hidden. Subsequent camera popover showed `暂无相机`. |
| Read-only local service checks | `GET http://localhost:3101/health` returned HTTP 502. `GET http://localhost:3100/health` failed to connect. Listener inspection found Node on 3101 and no listener on 3100. |
| Development proxy configuration | [web/vite.config.ts](../web/vite.config.ts) defaults `/api` and `/health` to `http://localhost:3100`; `VITE_PROXY_TARGET` can override it. The running process's override was not inspected. |
| Earlier web run (2026-09-10) | `pnpm --filter synphoneo-web exec vitest run --project unit`: 26 files, 325 tests passed. Superseded by the current run below. |
| Earlier gateway run (2026-09-10) | `pnpm --filter synphoneo-gateway exec vitest run --project unit`: 20 files, 255 tests passed. Superseded by the current run below. |
| Earlier typecheck (2026-09-10) | `pnpm typecheck`: web, gateway, and tools passed. |
| Earlier lint/build/tools run (2026-09-10) | `pnpm lint` and `pnpm build` passed; tools unit project passed 49 tests in 8 files. Together with the earlier web/gateway runs, all 629 workspace unit tests passed. Live NAS integration was not rerun. |
| Earlier bundle cross-check (2026-09-10) | That Vite build reported JS 78.04 kB gzip and CSS 3.02 kB gzip, approximately 81.06 kB total. This is a historical build-size cross-check, not the current bundle or a repeat of the cold-load measurement. |
| Current source verification (2026-09-25) | `pnpm typecheck`, `pnpm lint`, `pnpm build`, and `pnpm test` succeeded. Unit totals: gateway 301, web 346, tools 52. NAS integration and real-library acceptance were not run. |
| Current bundle cross-check (2026-09-25) | `pnpm build` reports JS 79.94 kB gzip and CSS 3.23 kB gzip (83.17 kB combined by Vite). This is not a fresh cold-load performance run. |
| Side-note cross-check: independent cache reproduction | Fastify injection with two synthetic gateway sessions and a transport double: A → 200, B → 200, identical synthetic JPEG bytes, exactly one upstream thumbnail call. The double would deny B if called. No real NAS used. |
| Browser automation limit (2026-09-10) | Dedicated browser discovery failed with `Codex auth token is unavailable`; native Chrome accessibility and screenshots remained usable. No DOM/network browser instrumentation or fresh performance benchmark was performed in that audit. |
| Historical evidence | [ACCEPTANCE.md](ACCEPTANCE.md), [PERF.md](PERF.md), [API_MAP.md](../API_MAP.md), and [PRD.md](../PRD.md) contain earlier fixture-library results. These are historical claims, not fresh passes on the opened 82,396-item library. |

Screenshots were inspected in the conversation; this report does not claim a saved screenshot archive. No credentials, cookies, or photo files were extracted. No NAS integration suite, account change, upload, or destructive test was run. The gateway was not restarted during this audit, so fresh end-to-end acceptance remains blocked.

Corrections to the initial UI evaluation:

- The whole camera row already has an `onClick`. The first selection was followed immediately by dismissal, which cancels its pending 300 ms commit. Issue 4 describes the actual problem.
- The disappearing four-second toast follows PRD §7.7. Persistent recovery is a proposed contract improvement, not proof that the timer violates the PRD.
- Dense typography and the unexplained density number are usability observations. The PRD deliberately specifies a compact desktop interface; no contrast or size violation was measured.
- A missing gateway explains the fresh-data failures. This is not evidence that every filter or folder API is individually broken, nor evidence that the NAS is down.

## Draft issue index

Priority here means repair order, not the PRD's P0/P1 feature tiers. Critical = possible cross-account disclosure; high = broken or misleading core workflow; medium = incomplete behavior or acceptance; low = usability refinement.

| ID | Priority | Draft title | Evidence level |
|---|---|---|---|
| 1 | High | Restore the gateway behind the running development UI | Observed service failure |
| 2 | Critical | Scope gateway caches to the authenticated session and space | Independently reproduced with two synthetic sessions; real-NAS test pending |
| 3 | High | Route shared-space media and EXIF through FotoTeam | Confirmed code gap; populated shared-library test pending |
| 4 | High | Keep checked filters when a popover closes during debounce | Observed sequence and explicit implementation/test behavior |
| 5 | High | Distinguish unknown, stale, and successful result counts | Observed and confirmed in code |
| 6 | High | Show facet fetch failures instead of empty-library claims | Observed and confirmed in code |
| 7 | Medium | Keep a recovery action available after the failure toast expires | Observed; product change proposal |
| 8 | Medium | Complete keyboard and accessibility behavior for filter lists and axis | Static implementation gap; assistive-technology acceptance pending |
| 9 | Medium | Reconcile acceptance claims, pending checks, and performance conditions | Documented contradictions |
| 10 | Medium | Mark undelivered P1 features explicitly in the release scope | Source inventory versus PRD |
| 11 | Low | Give density choices meaningful visible labels | Observed and confirmed in code |
| 12 | High | Stream video/original responses and support byte ranges | Confirmed transport/route gap; large-file playback benchmark pending |
| 13 | High | Correct the documented subpath deployment | Confirmed source and freshly built asset URLs |

## Issue 1: restore the gateway behind the running development UI

**Evidence.** The browser initially displayed existing content, but new requests failed. At follow-up inspection, 3101 answered `/health` with 502 and 3100 refused connections. README documents separate gateway and web processes. The evidence establishes the missing default upstream now; it does not establish why the process stopped or when.

**Proposal.** Check the running Vite target, start the documented gateway on that target using the existing configuration, and verify its startup log without printing credentials. Keep both dev processes attached to a durable local runner. A small root development command that starts both and reports either child's exit would prevent a frontend-only launch from looking healthy. Reuse existing scripts; no service framework is needed.

**Acceptance.** Both direct and proxied `/health` return 200. An authenticated reload loads the timeline. Select a camera, clear it, and open two folders; each returns fresh results. Record the actual error if NAS access fails after the gateway becomes reachable. Do not call `/health` alone proof of NAS connectivity: [server.ts](../gateway/src/server.ts) returns static gateway health/config.

## Issue 2: scope gateway caches to the authenticated session and space

**Evidence.** [server.ts](../gateway/src/server.ts) creates one cache set per gateway. [caches.ts](../gateway/src/caches.ts) keys facets only by space and buckets only by serialized Filter. [facets.ts](../gateway/src/routes/facets.ts) and [data.ts](../gateway/src/routes/data.ts) check that a session exists, then use those shared keys. [media.ts](../gateway/src/routes/media.ts) serves cached thumbnail bytes keyed by item ID, size, and cache key without a NAS permission check on cache hits. [assetSideCache.ts](../gateway/src/assetSideCache.ts) keys metadata only by numeric item ID.

**Impact.** A second authenticated account can receive the first account's cached facets and bucket counts for the same space/filter. A known cached thumbnail URL can return bytes loaded under another session. Numeric IDs also lack personal/shared context.

**Independent reproduction added after the side note.** Built the current gateway, constructed it with the existing transport injection seam, seeded one synthetic asset-side entry, and created sessions A and B. The transport returned synthetic JPEG bytes for A and would return 403 for B. A fetched the thumbnail, then B requested the same URL. Both responses were 200 with identical bytes; the upstream thumbnail call count stayed at one. B's response carried `public, max-age=31536000, immutable`. This independently confirms the other review's reported cache-hit reproduction. No real account or photo was used, and it is not a real-NAS multi-account test.

**Proposal.** Use the existing gateway session identity as the cache namespace, plus space and existing keys. Apply the same namespace to in-flight request coalescing and asset-side metadata. Session scoping is simpler than inventing a permissions cache. Keep entries bounded and clear or expire session-owned entries when the session ends. Review browser thumbnail URL/cache identity as part of the same fix: the current public immutable URL contains no account or space identity, so changing only the server-side key does not isolate browser cache reuse. Use an opaque session-specific cache namespace and private cache policy, with a PRD decision updating §6.4/D33 where necessary. Never put the NAS sid in URLs.

**Acceptance.** With two legitimate sessions having different library permissions, warm each cache under A, then request the same filter and known thumbnail URL under B. B must receive only B's authorized data. Verify concurrent misses do not join across sessions, personal/shared ID collisions remain isolated, and logout/login does not reuse another account's browser-cached image. Run this with recorded fixtures or explicitly designated test accounts; do not use another person's photos as an exploit fixture.

## Issue 3: route shared-space media and EXIF through FotoTeam

**Evidence.** List/facet routes use `apiFor(..., space)` in [shared.ts](../gateway/src/routes/shared.ts). Media routes call `API.thumb`, `API.download`, and `API.streaming` directly. [exif.ts](../gateway/src/routes/exif.ts) calls `API.item` directly and still comments that shared EXIF will arrive with M3. [client.ts](../web/src/api/client.ts) media/EXIF URLs carry only IDs; asset-side entries do not retain space. The existing acceptance report only proves the permission-denied shared-space case.

**Impact.** Populated shared timelines can load metadata yet fail to display the correct thumbnail, original, video, or EXIF. The source cannot reliably distinguish colliding item IDs across spaces.

**Proposal.** Carry space through media and EXIF requests and resolve all four routes with the existing `apiFor` helper. Include space in frontend EXIF caches and gateway asset metadata/cache keys. Update the DTO/route contract explicitly; do not infer space from an unqualified item ID. Coordinate with issue 2 so ownership and space are handled once.

**Acceptance.** Using an account with actual shared content, verify shared photo thumbnail → xl → EXIF → original and shared video playback. Confirm NAS calls use FotoTeam, then switch to personal and verify no cached image or metadata crosses spaces. Include equal numeric IDs in fixture coverage.

## Issue 4: keep checked filters when a popover closes during debounce

**Reproduction.** Open camera, search `iPhone`, click the iPhone 12 row, and click outside within 300 ms. The selection disappears. Leaving the popover open long enough commits it.

**Evidence.** `useDimensionDraft` in [DimensionPopovers.tsx](../web/src/features/filters/DimensionPopovers.tsx) clears the pending commit timer on unmount. [ChipBar.spec.tsx](../web/test/unit/features/filters/ChipBar.spec.tsx) explicitly expects dismissal before the timer to discard the selection. The row itself is a full-width clickable button in [popover.tsx](../web/src/features/filters/popover.tsx).

**Contract.** PRD §7.3 says checking takes effect, with 300 ms debounce and no confirmation button. A hidden cancellation window makes a normal click appear ineffective. The existing test encodes the contrary interpretation.

**Proposal.** Preserve the final selection on ordinary dismissal by flushing a dirty draft before closing. Keep request coalescing while the list remains open. Do not blindly commit every cleanup: unmount caused by logout or a space change must not restore a stale selection. Use explicit close handling and cancel obsolete context changes.

**Acceptance.** Row-center and checkbox-area clicks each work. Click outside at 0/100/299 ms and verify the checked condition survives. Rapid checks still produce one final filter application. Switching space or logging out cannot commit an old draft. Revise the contradictory cancellation test.

## Issue 5: distinguish unknown, stale, and successful result counts

**Evidence.** Events inherited export's displayed 1,871 count while its request failed. The global count stayed at approximately 82,396 while a camera filter was selected; after reload without buckets it showed approximately 0. `SparseListEngine.setFilter` in [engine.ts](../web/src/features/timeline/engine.ts) clears pages but retains the old layout/buckets. `FolderGrid` renders the new folder name alongside `layout.totalItems`. `syncTotalCount` in [TimelineGrid.tsx](../web/src/features/timeline/TimelineGrid.tsx) converts the engine's missing-layout total into 0. [TopBar.tsx](../web/src/app/TopBar.tsx) reads this timeline count even in folder view.

**Proposal.** Track whether the committed layout belongs to the requested filter. Hide the count until that filter's count/buckets succeeds, or label retained data as belonging to the previous view. Preserve already-loaded content for a failed refresh of the same filter. Choose one count for the active view, rather than displaying an unrelated timeline total next to a folder total. Avoid replacing unknown counts with zero.

**Acceptance.** Delay and fail folder B after loading A. B never claims A's count. On a failed initial load, no zero-result claim appears. A successful empty response still displays the proper empty state. A same-filter refresh failure retains loaded cells. Verify camera and keyword transitions too.

## Issue 6: show facet fetch failures instead of empty-library claims

**Evidence.** With the gateway unavailable, the camera popover displayed `暂无相机`, despite previously listing many real cameras. `SearchDimensionPopover` catches load failure and sets facets to null/loading false, which renders the empty list copy. `ChipBar` silently catches initial facet failures and `dimensionAvailable` returns true for every unknown facet. Consequently the album button reappears after a failed boot, contradicting D31's hidden-album contract.

**Proposal.** Separate loading, successful empty, and failed facet states. Reuse the request error handling with a retry action; show `暂无相机` only after a successful empty response. Hide capability-dependent controls until the server confirms availability, and keep D31 albums hidden on this deployment. Audit the folder/rating popover failure paths at the same time.

**Acceptance.** A failed facet request shows failure/retry and no empty-library assertion. Retrying after service recovery loads choices without a page reload. A successful empty camera facet shows `暂无相机`. Missing album key never renders the album button, including during boot failure.

## Issue 7: keep recovery available after the toast expires

**Evidence.** The Retry control disappeared before the native UI could activate it; refreshing state confirmed removal. [Toast.tsx](../web/src/ui/Toast.tsx) defaults to 4,000 ms, as PRD §7.7 requires. The engine has periodic bucket refresh, so recovery is not necessarily impossible, but users have no visible way to request it after dismissal.

**Proposal.** Keep the four-second notification for transient feedback and add a small persistent failed-load state with Retry in the affected view. Clear it on success. Reuse `refillViewport`; avoid a second retry engine. This requires an explicit PRD §7.7 update because the current behavior follows that specification.

**Acceptance.** Fail initial loading and same-view refresh separately. After more than four seconds, a keyboard-accessible Retry remains available. Once the service recovers it reloads successfully and disappears. Existing content stays visible during a failed refresh. Busy 503 handling remains separate.

## Issue 8: complete keyboard and accessibility behavior

**Evidence.** The native accessibility tree flattened facet options into text. Source uses buttons with `role="option"` inside a listbox, with no listbox arrow-key navigation or active-option management. Virtualization only renders a slice, so Tab alone cannot reach every option without scrolling. [AxisBar.tsx](../web/src/features/axis/AxisBar.tsx) is a pointer-operated div with no tab stop or keyboard handler. PRD §7.8 requires visible focus for clickable elements. This is distinct from optional grid arrow navigation.

**Proposal.** Prefer labeled native checkboxes for filter rows if keeping ordinary Tab/Space interaction; ensure offscreen choices remain reachable through a keyboard-operated list. Alternatively implement the full listbox interaction pattern rather than mixing semantics. Make the axis keyboard-operable with an appropriate accessible value and focus indicator. Give dialogs accessible names and verify focus entry/return while reviewing these paths.

**Acceptance.** From the keyboard alone, open a dimension, search, select/deselect, reach a choice beyond the first rendered slice, close, and return to the trigger. VoiceOver announces the name and selection state. The axis can receive focus and move/jump predictably. Do not treat the native tool's flattened tree alone as proof of screen-reader failure.

## Issue 9: reconcile acceptance and performance claims

**Evidence.** [ACCEPTANCE.md](ACCEPTANCE.md) §b records D33 filter passes and D34 accepted first-screen/axis deviations. Its later open-failures section still calls all three timing budgets failed and proposes the already-implemented LRU. Its 13-case table still marks the date leg and axis timing failed without the D34 disposition. The validation-area table contains 104 pending assertions across areas, and the report itself acknowledges missing per-assertion evidence accounting. README still calls NAS model/version pending even though the acceptance report records the supplied model and DSM version. The installed Photos package version is not explicitly recorded in the conditions table.

**Performance qualification.** PERF records warm-key filter runs of 1,125–1,774 ms, but also first-application runs of approximately 3,843–3,940 ms when bucket keys were not prewarmed. D33 explicitly permits warmed thumbnail cache conditions; bucket-key prewarming is an additional condition that must be visible in the verdict. D34 accepts DS420j first-screen and axis deviations; do not reopen those as unapproved misses or relabel them as meeting the original budgets.

**Proposal.** Rewrite the report around one current verdict per assertion: verified, failed, accepted deviation, withdrawn, or unverified. Link concrete evidence and date. Preserve historical measurements separately. Do not flip pending to passed based on comments saying a feature was exercised. Record repeat-filter and first-filter timings separately, and record hardware, installed Photos version, browser viewport, library size, and cache conditions.

**Acceptance.** Every PRD §11 case has one noncontradictory status and evidence. All pending assertions have either fresh evidence or an explicit unverified disposition. D31/D33/D34 are reflected consistently in README, acceptance, and performance summaries. Repeat the relevant journeys on the actual library after issue 1 is resolved.

**Repeatable browser coverage.** The side note correctly identifies `web/test/integration/smoke.spec.ts` (historical placeholder, since removed; replacement commands are in [OPERATIONS.md](OPERATIONS.md)) as a placeholder: its sole assertion checks that global `fetch` exists. Historical agent-driven browser journeys and the CDP performance tooling do exist, so this is not an absence of all browser testing. Add a documented, repeatable functional browser command covering login/session expiry, filter apply/clear, shared media, and logout/account switching, with assertions against visible results and failed requests. Reuse existing browser tooling where practical. A green placeholder suite must not be presented as release-level integration coverage. Report required test-data/permission gaps explicitly rather than silently skipping them.

## Issue 10: state which P1 features remain undelivered

**Evidence.** PRD §3 lists EXIF range filters, unknown-person/camera filters, grid keyboard navigation, and Service Worker thumbnail caching. The UI/store exposes no numeric EXIF ranges or unknown-value controls; grid cells have no arrow-navigation implementation; no Service Worker registration/cache implementation was found under `web/src`. `itemType` exists in the DTO but has no photo/video filter control. M3 is marked optional and names only a subset of these features.

**Proposal.** Add an explicit release-scope table distinguishing implemented P1, deferred P1, and withdrawn functionality. Do not build a Service Worker just to close a checklist when HTTP caching meets the intended release need. If these P1 items are required for this release, implement and accept them individually: first probe official range/unknown-value semantics, then add the smallest supported UI. Do not infer unsupported predicates client-side.

**Acceptance.** Each advertised P1 item is either working with evidence or clearly deferred. The release no longer implies completion of every PRD feature. Photo/video type filtering is marked API-only until the UI is delivered.

## Issue 11: label density choices meaningfully

**Evidence.** The visible control says `160`; [TopBar.tsx](../web/src/app/TopBar.tsx) renders the raw cell size. Its accessible label and title already say `密度切换`, so this is a visible discoverability improvement, not a missing accessible name.

**Proposal.** Use short visible labels such as `紧凑`, `标准`, `宽松`, keeping existing 120/160/240 behavior. Include the current choice in the accessible label. Keep the compact toolbar; no settings page is needed.

**Acceptance.** Each click advances to the expected size and label, preserves the first visible asset, and remains usable at the PRD's 1280px minimum viewport. Check at 100% zoom before claiming a sizing defect.

## Issue 12: stream video/original responses and support byte ranges

**Evidence.** `makePoolTransport` in [gateway/src/dsm/client.ts](../gateway/src/dsm/client.ts) calls `Buffer.from(await response.body.arrayBuffer())` before returning. Both original download and video routes await this complete buffer before sending a reply. `DsmTransportRequest` has no forwarded request-header field, and the response DTO retains neither `Content-Range` nor `Accept-Ranges`. The route never reads the browser's `Range` header; `isMediaBytes` accepts only status 200, so a legitimate upstream 206 would not pass. Media also inherits the thumbnail timeout, 15 seconds by default, for completion of the entire response.

**Impact.** Memory grows with the complete file size for each concurrent download, playback cannot receive initial bytes until the NAS transfer finishes, and range-based seeking is unsupported. A transfer taking more than the inherited deadline can fail even while data is arriving. These consequences follow from the code; this audit did not measure a large real video or claim an observed out-of-memory event. Small historical MP4 fixtures do not establish large-file readiness.

**Proposal.** Keep buffered thumbnail handling for the bounded thumbnail LRU. Add a streaming path for originals/video using the existing Undici and Fastify facilities. Forward validated `Range` and relevant conditional headers, propagate 200/206/416 and the corresponding content headers, and apply backpressure. Abort the upstream stream on client disconnect. Keep concurrency permits until the stream finishes or aborts. Use a media-appropriate connection/idle timeout rather than requiring a complete large file within 15 seconds. Preserve NAS error-envelope detection before committing response headers using a bounded prefix or bounded JSON error read; do not buffer the full media to inspect it. Keep Streaming→Download fallback, but verify the supported Streaming quality against a genuinely transcoded asset: the current route hard-codes `quality: 'original'` while its comment says that value was invalid on the tested DSM.

**Acceptance.** Use a controlled chunked transport/local HTTP fixture to prove the client receives bytes before upstream EOF and memory does not grow with total file size. Verify full GET, valid byte range returning 206/Content-Range, unsatisfiable range returning 416, cancellation, and permit release. Then test playback and seeking on a large authorized NAS video and a transcoded sample. Preserve thumbnail caching and map NAS JSON failures cleanly without sending them as video.

## Issue 13: correct the documented subpath deployment

Resolution after this audit: the example now uses root-path `location /` and explicitly excludes subpath hosting; see [OPERATIONS.md](OPERATIONS.md). The original finding below is retained as history.

**Evidence.** README's nginx example exposes only `location /synphoneo/` and strips that prefix when forwarding. [web/vite.config.ts](../web/vite.config.ts) sets no build `base`; freshly built `web/dist/index.html` references `/assets/index-t8Ebi3_G.js` and `/assets/index-DyAwmZlb.css`. [web/src/api/client.ts](../web/src/api/client.ts) requests `/api/...` and `/health` from the origin root. These URLs bypass `/synphoneo/`, so the example alone cannot serve the application correctly. No nginx deployment was executed in this cross-check.

**Proposal.** The smallest fix is to document deployment at a dedicated hostname's root and remove the unsupported subpath claim. If subpath hosting is required, introduce one explicit base path shared by Vite asset generation and all API/health/media URL builders, and verify cookie path and reverse-proxy rewriting. Changing only Vite's asset base is insufficient. Record the chosen supported deployment contract.

**Acceptance.** For root-only support, launch exactly the corrected proxy example and verify asset loading, login, thumbnail, video, original, and reload. For subpath support, repeat at `/synphoneo/` with no origin-root `/assets`, `/api`, or `/health` fallback routes; all browser requests must stay within the intended mount. Add a built-app smoke check rather than relying on the Vite dev proxy.

## Feature delivery matrix

“Implemented” means code and local tests exist, not that this audit freshly verified the NAS journey. “Historical” refers to the existing acceptance/performance artifacts. No overall percentage is given because optional features, withdrawn requirements, and unverified DoDs must not be counted as interchangeable passes.

| Promised capability | Delivery assessment | Evidence / remaining work |
|---|---|---|
| Account/password/OTP login and mapped errors | Implemented; historical live evidence | Auth routes, LoginForm, auth unit tests. Fresh login/error matrix blocked by issue 1. |
| Server-held sid, inline session-expiry login and request replay | Implemented; historical live evidence | API client/re-login code and tests. Revalidate position/filter retention after gateway restart; cache isolation issue 2 remains. |
| Read-only API whitelist | Implemented and unit-covered | Gateway whitelist/client tests. This audit performed no NAS writes. |
| Personal timeline with monthly sticky sections | Implemented; initial rendering observed | TimelineGrid/layout/engine. Fresh loading currently blocked. |
| Sparse paging, page limits, aborts, 60-second refresh | Implemented and unit-covered | Engine/pageCache. Full real-library consistency and import visibility not rerun. |
| Three densities and anchor preservation | Implemented and unit-covered | Store, layout, grid tests; visible label improvement in issue 11. |
| Draggable year axis, highlight, settle-only fetches | Implemented; historical functional/performance evidence | AxisBar/axisModel/engine. Keyboard access incomplete; fresh timing unverified. |
| Folder tree, lazy child loading, collapse, folder grid | Implemented; interactions observed but data failed | FolderTree/FolderView/FolderGrid. Count attribution issue 5. Three-level/empty-folder acceptance needs live retest. |
| Include subfolders | Implemented | Folder filter mapping and toggle; historical official API probe supports it. |
| Date range and shortcuts | Implemented and unit-covered | DimensionPopovers/conditions. Fresh result accuracy unverified. |
| Camera and lens filters | Implemented; camera search/selection observed | Result loading blocked; selection-dismissal bug in issue 4. |
| Person and tag filters | Implemented but real-data acceptance deferred | Historical fixture had no faces/usable tags. Require actual facet IDs and official Photos comparison. |
| Rating and unrated filters | Implemented and unit-covered | RatingPopover, RATING_VALUES, officialFilter, D25. Fresh varied-rating result accuracy unverified. |
| Folder filter chip | Implemented and unit-covered | FolderPopover and gateway mapping. Fresh accuracy unverified. |
| Album filter and covers | Withdrawn on this DSM, not delivered | D31 explicitly hides it and rejects nonempty albumIds. Boot failure wrongly exposes button, issue 6. Dormant code is not delivery. |
| AND across dimensions, OR within dimension | Implemented; historical partial integration | Official filter mapping. Need real person/tag/rating combinations, not just camera/date/folder. |
| Searchable facet lists, chips, clear, overflow | Implemented; partial UI verification | Popover/ChipBar tests. Issues 4, 6, 8 prevent an unconditional pass. |
| Keyword search with exclusive mode | Implemented and unit-covered | TopBar, store, data route. Combining keyword with filters is deliberately excluded by D3. Live results need retest. |
| Result counts and empty states | Partial | Issue 5 misattributes stale counts; issue 6 treats failure as emptiness. |
| Photo lightbox, Right/Left, Escape | Implemented; opening/Right/Escape observed | Lightbox. Left/end bounds and page-boundary journey unit-covered, not freshly exercised. |
| xl upgrade, ±2 preload, original link, EXIF and `i` | Implemented; historical and unit evidence | Small photo and date text observed, but fresh xl/original/EXIF network success not established. Small display alone is not a confirmed sizing bug. |
| Lightbox cleanup after 30 switches | Historical pass, not rerun | PERF reports 0 MB post-GC delta. |
| HTTP thumbnail caching and bounded gateway LRU | Implemented; historical cache/performance evidence | D33/media/caches. Account and space isolation must be fixed, issue 2. |
| Gateway request caps, timeouts, bounded queues | Implemented and unit-covered; historical live peaks | Semaphores/client tests, PERF. Fresh whole-run logs not collected. |
| Deep-offset monthly fallback | Implemented; historical evidence | D26/data route. |
| Dark desktop UI and compact toolbar | Delivered in observed UI | Mobile layout and light theme are explicit non-goals. Full contrast/1280px acceptance not measured. |
| `/`, Escape, visible focus/accessibility | Partial | Global key tests pass; axis and list interaction gaps in issue 8. |
| Failure/retry, busy state, retain content | Partial | Toast/engine tests pass; persistent recovery improvement and misleading state bugs remain. |
| Docker and one-port production serving | Implemented; historical deployment evidence | Dockerfile, static-serving tests, README. Container build/run and HTTPS/subpath deployment not rerun. |
| Shared-space browsing, P1 | Partial, not complete | Metadata prefix routing exists; shared media/EXIF incomplete, issue 3. Historical no-permission empty state is insufficient. |
| Video thumbnails, duration, playback, P1 | Partial; small-file playback has historical evidence | D32/media/lightbox. Full buffering and missing ranges limit large-file readiness, issue 12. Transcoded Streaming quality remains unverified. |
| Live Photos | Implemented branch, real pairing unverified | D29 synthetic pairs did not merge. Need real iOS sample: one cell and playable motion. |
| Remember view, position, filters, P1 | Implemented; historical evidence | remember/store/grid tests. Reviewed current uncommitted edits as part of the working tree; fresh persistence journey not rerun. |
| Remember device for 30 days | Implemented cookie mechanism, expiry journey unverified | Auth/session tests; historical manual deferral. Test controlled expiry without waiting 30 days where possible. |
| Month ticks and density bars, P1 | Implemented and unit-covered; historical live evidence | AxisBar and axisModel. |
| Focal length/aperture/shutter/ISO range filters, P1 | Not delivered | No corresponding Filter/UI fields. EXIF display is not range filtering. |
| Unrecognized faces / unknown cameras, P1 | Not delivered | No controls or explicit predicates found. Generic empty facet handling does not implement these. |
| Grid directional keyboard navigation, P1 | Not delivered | No grid arrow handler. Lightbox arrow navigation is a separate feature. |
| Service Worker thumbnail cache, P1 | Not delivered | No registration/worker implementation. Existing HTTP caching is delivered separately. |
| Photo/video type filter, P1 | API capability only | `itemType` exists in DTO/mapping; no frontend control. |
| First screen ≤1.5s and axis landing ≤1.5s | Accepted DS420j deviations, not original-budget passes | D34: first screen 1,551–1,684 ms; fetch-dependent axis 1,579–1,902 ms in recorded runs. |
| Filter response ≤2s | Qualified historical pass | Warm bucket/thumb keys passed; first-filter measurements exceeded 2s. Issue 9 requires explicit conditions. |
| Scroll long tasks/frame loss/heap budgets | Historical pass | PERF records 0 ≥100ms tasks, ≤0.21% dropped frames, +1/+2/+2 MB heap. Actual opened library not benchmarked. |
| Initial JS+CSS gzip <300KB | Fresh build pass | Side-note cross-check rebuilt JS+CSS: approximately 81.06 kB gzip per Vite, comfortably under budget. Historical PERF's 70,824 bytes refers to an older bundle. |
| Documented reverse-proxy subpath deployment | Not supported by the current example/build | Root-relative asset/API URLs escape `/synphoneo/`, issue 13. Root production serving remains separately implemented. |

## Proposed repair and acceptance order

1. Restore the development upstream and establish one healthy authenticated baseline. Record the effective proxy target and runtime revision.
2. Fix account/space isolation and shared media routing together, with bounded test coverage for two sessions and both spaces. Complete streaming/range handling before accepting large-video playback.
3. Fix selection dismissal, count ownership, and facet failures. Add targeted regression cases to the existing test suites.
4. Agree the persistent recovery behavior, complete keyboard access, and improve density labeling.
5. Correct and verify the deployment example, add repeatable functional browser coverage, and retest the 13 PRD §11 journeys on the actual library. Compare person/tag/rating/filter results with official Photos using supported read-only paths. Use real shared and iOS Live Photo samples only where available; keep unavailable cases explicitly unverified.
6. Reconcile the acceptance report and release scope. Benchmark with declared cache conditions and preserve D34's accepted hardware deviations.

Do not treat all 629 passing unit tests as end-to-end delivery proof. Several tests intentionally encode the behavior being challenged. The cross-account thumbnail failure is independently reproduced with a transport double; a corrected multi-account implementation and populated shared-library journey still need acceptance.

The other review's architectural recommendation is sound: retain the single Fastify gateway, React frontend, read-only whitelist, bounded concurrency, and virtualized timeline. These findings call for targeted corrections, not an architectural rewrite.
