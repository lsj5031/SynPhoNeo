# Performance improvement plan

> **Historical record.** This document describes the web + gateway version, which was removed in `42a0cd5`. The `web/` and `gateway/` paths it names no longer exist; the app is now the native client in `client-nsh/`.

Historical review of base `969d32a`. The main pass shipped in `9e5fe55`; recent-query reuse followed in `d20f87c`. The observations, test counts, and build estimates below describe that original review. See [implementation evidence](PERFORMANCE-IMPLEMENTATION.md), query-reuse evidence, and the [remaining next-stage plan](PERFORMANCE-NEXT.md) for subsequent work.

Reviewed 2026-09-27 against the current working tree at base commit `969d32a`, including uncommitted changes. This is a code review and implementation plan, not a new live-NAS benchmark. No application source changes were made for this review.

The next stage should focus on reducing time to usable photos across every interaction. The existing virtualization, bounded page cache, HTTP thumbnail cache, gateway thumbnail LRU, and NAS concurrency limits are a sound base. The highest-value work is removing redundant requests, prioritizing visible content, and shortening serial dependencies. Bundle splitting or a framework change is a lower priority.

## Evidence and limits

- A production frontend build succeeded into `/tmp/synphoneo-performance-review-20260927`: JS 80.71 kB gzip + CSS 3.38 kB gzip = **84.09 kB**. This is compressed build size, not measured HTTP transfer size.
- **71 existing tests passed** across timeline engine, restored filter reconciliation, folder view, and lightbox suites. These establish existing behavior; some explicitly enforce scheduling rules this plan proposes changing.
- `docs/PERF.md` contains historical real-NAS results from September 9–10: about 1.55–1.68 s first screen with warmed gateway caches; about 3.84–3.94 s for first applications of cold filter keys in one campaign; approximately 147 ms cached region re-entry. They are useful context, not current measurements.
- Current timings for populated shared space, large real photos/videos, many facets, and multiple simultaneous users remain unmeasured.
- The historical conclusion that software improvements are exhausted is too broad for the current code. An individual NAS list call imposes a real floor on uncached metadata, but duplicate work, serial dependencies, scheduling, and cached transitions remain improvable.

## Findings, ordered by expected benefit

### 1. Repair measurement before using it to accept improvements

**Confirmed:** `tools/src/perf/pagejs.ts:48` and several paths in `tools/src/perf/measure.ts` scroll `.grid-area`. The current shell makes that element an `overflow:hidden` wrapper; `.timeline-pane` and `.folder-grid-pane` own actual browsing scroll. A loop can complete without traversing the intended result set.

Other measurement gaps:

- Re-entry resource classification uses a fixed `60_000` ms cutoff (`measure.ts:633`), rather than the actual return-to-region timestamp.
- Time measurements use thumbnail `responseEnd`, which excludes subsequent decode and paint. Some zero-request results become `-1`; that is missing timing evidence, not proof of instantaneous completion.
- The viewport helper counts broken images as loaded. Record settled failures separately from successfully displayed photos.
- Global cell selectors can see both mounted views. Scope to the active pane and verify the expected result identity.
- Observer installation must survive every measured navigation; current axis-repeat navigation resets page globals.
- URLs, coordinates, fixture counts, and dates are hardcoded. Make the production surface and fixture expectations explicit runner inputs.

**Change:** extend the existing runner, using current Playwright helpers where useful. Assert actual scroll displacement, changed visible item IDs, and expected final content. Measure interaction-to-feedback, first preview, 90% visible photos ready, full visible completion, and full-quality lightbox readiness independently. Use successful decode/load plus a paint opportunity; record network timings alongside this rather than substituting them for visible readiness.

**Done when:** a deliberate no-op scroll fails; a cached navigation still produces a valid positive duration; failed media cannot satisfy the successful-photo budget; every artifact records build, hardware, library, viewport, active view, and cache state.

### 2. Remove redundant boot and hidden-view work

**Confirmed:** `App.tsx` mounts both views immediately. `FolderTree` fetches root and restores ancestors while hidden. A remembered folder selection starts its count/page engine too. `SparseListEngine.open()` installs polling and focus refreshes without view/document visibility gating. Timeline loading also starts when the remembered active view is folder.

**Confirmed:** `app/store.ts:227` reconciles facet IDs by allocating fresh arrays even when all IDs remain valid. `TimelineGrid` depends on those array identities, so facet resolution triggers a filter reset, clears pages, and can repeat loading for an unchanged query.

**Change:**

- Keep unchanged selections referentially stable and skip logically identical filter transitions.
- Mount a view on first activation, retain it afterward for quick returns, and pause its network work when inactive. Keep freshness timestamps so activation refreshes only when due.
- Suspend background polling while the document is hidden; refresh the active stale view on return.
- Put active-view metadata ahead of optional facet enumeration and hidden folder restoration. On-demand facet interaction should promote its request.
- Reuse/coalesce equivalent root-folder reads where contracts match. Facets currently request 100 root folders and the tree 1000; don't merge them by returning truncated results.

**Done when:** an unchanged facet response causes no second timeline reset; unvisited hidden views issue no browsing requests; switching back preserves scroll/content; polling does not compete with an active interaction; invalid restored filters still reconcile correctly.

### 3. Let scrolling load useful content before the user stops

**Confirmed:** `engine.ts:238` resets a 100 ms trailing timer on every scroll event. A unit test explicitly asserts no page requests during continuous scrolling. Smooth frame rates can therefore coexist with unloaded photos once the user leaves the cached band.

**Confirmed:** `fetchViewport()` requests pages in ascending order across the overscan band. A page above the viewport can enter the two-slot metadata queue before a visible page.

**Confirmed:** the post-axis-drag branch loads only the page containing the top visible item and returns. If the landing viewport crosses a 200-item page boundary, its remaining visible page may wait for another scroll/refresh.

**Change:** separate ordinary wheel/touch scrolling from axis scrubbing. During ordinary scrolling, schedule missing visible pages when the required page set changes, with bounded frequency and concurrency. Request visible pages first, then a small directional overscan band. During axis drag, continue suppressing speculative work; after release fill the entire visible range, then defer overscan. Cancel obsolete queued requests.

**Done when:** sustained scrolling loads new visible pages without requiring a pause; every visible page at a boundary landing completes without another gesture; visible work precedes overscan; DOM and memory stay bounded; five seconds of axis scrubbing produce no speculative list calls.

**Contract update:** PRD §§5.3/6.3 and existing tests require waiting for scroll stop and at most one landing-page request. Replace those implementation rules with visible-content, request-volume, and concurrency budgets. A fixed one-page limit cannot guarantee a complete viewport at every density and landing position.

### 4. Carry cancellation and priority through the gateway

**Confirmed:** browser item/bucket fetches accept abort signals, but JSON `DsmClient.CallOptions` has no caller signal, `send()` supplies a new unrelated signal, and `Semaphore.acquire()` cannot remove abandoned waiters. Folder counts do not accept a browser abort signal either. Obsolete work can still occupy scarce NAS slots after a filter or folder change.

**Confirmed:** the logged `durationMs` includes queue wait and upstream work together. Transport timeouts begin after semaphore acquisition, so long queue waits are outside those limits.

**Change:** propagate cancellation from browser request lifetime through gateway handling, queue admission, and upstream transport. Preserve AbortError semantics in the web client. Make delayed retries and short-page recovery generation-aware so an old result set cannot enqueue work into a new one. Start with cancellation and visible-first admission; add a small foreground/background priority distinction only where traces show FIFO contention. Preserve fairness and the existing total NAS caps.

For shared in-flight loads, cancellation is consumer-aware: one departing caller must not cancel a load still needed by another. Dropping an upstream connection does not prove DSM stopped server-side computation; measure the actual reduction in pressure.

**Done when:** rapid A→B→C changes leave no queued requests/retries for A/B; C is not delayed by abandoned queue entries; cancellation releases slots exactly once; shared loads survive while they have consumers; queue wait, upstream time, cancellation, and cache hit/miss are separately observable.

### 5. Overlap first-page metadata with layout/count work

**Confirmed:** timeline boot/filter changes run buckets → items → thumbs. Folder browsing runs count → items → thumbs (`FolderGrid.tsx:64`). Keyword search uses a count-backed pseudo-bucket, so it has the same dependency.

**Change:** prototype fetching the known target page concurrently with bucket/count metadata, within the existing two-list-call cap. Prioritize these above ancillary requests. Use offset 0 for a new query, and the remembered target page for restored browsing where valid. Keep the page result through initial bucket application rather than clearing it again. Abort or discard it if the query changes; avoid unnecessary work for empty results.

For the timeline, retain accurate month layout before attaching items to sections. For folders/search, evaluate rendering the first page before an exact total arrives as a separate UX change if overlapping alone is insufficient.

**Expected effect:** the metadata dependency can approach `max(bucket/count, page)` rather than their sum. This is a hypothesis: parallel NAS work may slow both requests on a DS420j, so retain only if production traces improve visible readiness without worse tail latency or NAS load.

**Done when:** first-page fetch no longer waits unnecessarily for counts; cold boot/filter/folder/search improve on the same hardware and cache state; page and bucket alignment, restored positions, empty results, and library mutation remain correct.

### 6. Make photo navigation immediately use work already completed

**Confirmed:** `Lightbox.tsx:58,249` imposes a 250 ms settling gate on the displayed XL image, including initial open and a fully prefetched neighbor. Neighbor preloads are recreated and cleared on each settled transition, have no explicit low priority, and only inspect already-loaded metadata pages. The next metadata page starts when navigation crosses the page edge.

**Change:** start the selected image promptly on initial open and isolated navigation; display already-decoded prefetched neighbors immediately. Keep a settling policy for rapid repeated key navigation and speculative EXIF/neighbor work. Preserve overlapping neighbor preloads, assign them low priority, and favor the navigation direction. Near a page boundary, prefetch one next metadata page when idle and within the budget. Use the existing grid tier as the immediate preview when available, including `m` at large density.

**Done when:** cached next/previous navigation has no artificial 250 ms wait; current-image bytes precede speculative bytes; normal page-edge transitions and slideshow advances do not repeatedly wait for a fresh list call; fast key repeat and close leave bounded requests and memory.

### 7. Treat video and original delivery as distinct workloads

**Confirmed:** original/video responses already stream and forward byte ranges. `callBinaryStream()` holds a slot from the same thumbnail semaphore until consumption completes. Several large downloads can reduce thumbnail capacity for the whole gateway. Every video request tries Streaming before Download, including subsequent range requests. The current `quality: 'original'` parameter conflicts with a nearby comment saying that value was invalid in the probe.

**Change:** verify the real Streaming quality/API behavior before tuning it. If an item demonstrably lacks a rendition, consider a short, scoped negative cache so successive ranges don't repeat the failed probe; expire it so later transcoding is discovered. Test reserving foreground thumbnail capacity and bounding long transfers while preserving an explicit aggregate media concurrency limit. Keep streaming and backpressure; never buffer full originals as an optimization.

**Done when:** large-video playback, seeking, original downloads, and a second browsing tab coexist without thumbnail starvation; ranges remain byte-correct; fallback latency and first decoded video frame are measured; long transfers cancel promptly on disconnect.

### 8. Follow with targeted rendering, caching, and deployment work

These are lower priority until measured, except the cache-lifetime mismatch below, which should be covered in regression journeys.

- `CellView` receives changing `scrollTop` and builds a thumbnail URL on every render; URL construction reads `document.cookie` per cell. Derive viewport priority separately, use stable cell props, and cache the session namespace with explicit login/re-login/logout invalidation. Apply memoization only to demonstrated hot paths.
- `ChipBar` subscribes to the entire app state, rebuilding chips and measuring widths on unrelated changes such as keyword draft updates. Narrow its subscriptions. Facet lists are already virtualized; first optimize repeated row mapping/search normalization if large facet sets cause typing delay.
- The folder tree renders all expanded rows. Add row virtualization only if realistic expansion counts cause long tasks; first make fetching and restoration efficient.
- Frontend pages retain up to 8,000 items per engine, while the gateway asset side cache retains 6,000 entries globally. Media routes require a side-cache entry before serving even cached thumbnail bytes. Long browsing, two views/users, or gateway restart can therefore leave retained frontend items unable to open originals/video. Design bounded metadata re-resolution or coordinated eviction; merely increasing one limit is not a general fix.
- Canonicalize set-valued filter IDs and effective keyword-mode identity before cache lookup; equivalent selection orders currently produce different JSON keys.
- Ensure cache bounds are real: `ThumbCache.set()` retains a sole oversized entry; facet and EXIF caches also need review under long sessions/many accounts. Prefer measured bounds over arbitrary cache growth.
- Session activity checkpoints encrypt and write synchronously inside request resolution (`sessions.ts:93,143`). Measure event-loop delay around checkpoints, especially on NAS-mounted storage. If material, serialize asynchronous atomic snapshots while preserving durable login/logout behavior.
- Static serving registers `@fastify/static` without explicit compressed-asset serving or long-lived hashed-asset policy. Verify the actual deployment headers and transfer encoding. Serve fingerprinted assets with long immutable caching and compression; keep HTML revalidatable. Do not recompress JPEG/video.

## Coverage matrix

| Journey / endpoint | Required variants | Primary acceptance signal |
|---|---|---|
| Login screen, `/health`, `/api/login`, logout | Fresh login, remembered device, restored session, inline re-login | Immediate control feedback; auth duration separated from post-login photos; no duplicate browsing boot |
| Timeline, `/api/buckets`, `/api/items` | Cold start, warm return, restored deep position, empty library | First preview and visible completion; bounded requests; correct restored anchor |
| Scroll / density / axis | Sustained wheel/touch, rapid reversals, 120/160/240 density, resize, page-boundary landing | Visible photos load during scrolling; no frozen placeholders; frame and memory budgets |
| Filters / keyword / facets | First uncached filter, repeats, multi-select, clear, rapid A→B→C, large facet search | Latest result wins promptly; no obsolete queue backlog; typing feedback stays immediate |
| Folders, `/api/folders`, `/api/count`, `/api/items` | First open, repeated expansion, deep restore, folder change, recursive toggle, empty folder | Visible branch and selected folder prioritized; cached expansion makes no new read |
| Personal/shared switching | Both populated, permission-empty, round-trip, overlapping numeric IDs | Correct scoped results; no stale cross-space image reuse; inactive views don't compete |
| Lightbox / EXIF | Open, cached next/previous, rapid keys, page edge, EXIF toggle, close/reopen | Preview, XL decode, and EXIF measured separately; bounded prefetch and heap |
| Slideshow | 3/5/10 s, photo/video mix, page edge, repeat, hidden tab, retry/skip | Loaded-media dwell is correct; next item prepared without runaway prefetch |
| Video / original | Large files, ranges, fallback, seek, disconnect, concurrent browser tab | First decoded frame / first bytes; sustained streaming; thumbnail capacity retained |
| Recovery and long sessions | Gateway restart, imports, unchanged total with redistributed months, cache eviction, re-login | Freshness and alignment preserved; retained items remain resolvable; no retry storm |
| Deployment | Built single-port app, actual proxy, LAN and intended remote link | Real transfer sizes, cache headers, TTFB, interaction latency, gateway event-loop delay |

## Delivery order and gates

1. **Measurement and baseline:** repair the runner, add separate queue/upstream/cache timing, and capture the current production baseline for the matrix. Reuse one authenticated campaign session. Measure cold browser+cold relevant gateway data, cold browser+warm gateway, and warm browser+warm gateway separately. Do not reset shared/live caches to establish a cold condition; use an isolated benchmark instance.
2. **Remove wasted work:** no-op reconciliation, lazy first activation with retained views, visibility-aware polling, cancellation and retry-generation cleanup. These are the first implementation tranche.
3. **Improve content scheduling:** ordinary-scroll loading, viewport-first page ordering, complete axis landing, then bounded parallel first-page experiments. Update corresponding PRD scheduling rules and tests together.
4. **Improve media transitions:** immediate cached XL, selected-image priority, retained neighbor preloads, page-edge preparation, video fallback and long-transfer scheduling.
5. **Profile and harden the remainder:** targeted React work, static delivery, cache lifetime/bounds, session checkpoint costs, and full regression measurement on the actual deployment.

Use three runs only as an initial smoke screen; collect enough repetitions for useful p50/p95 comparisons on representative interactions, and preserve every failed run. Measure multi-user pressure separately from single-user latency. Do not report a p95 from three samples as a stable tail-latency estimate.

Proposed acceptance targets (to calibrate against the repaired production baseline):

- Local control feedback: p95 ≤100 ms; representative interaction latency/INP ≤200 ms.
- Warm retained-view or cached-photo transitions: useful content ≤150 ms p95 where no network is required.
- Preserve the existing target-hardware goals of ≤1.5 s first screen/axis landing and ≤2 s filter result, explicitly labelled by cache state. On the DS420j, report absolute values plus relative improvement; do not guarantee a sub-NAS-round-trip uncached result.
- Sustained scroll: no ≥100 ms long task, <5% dropped frames at the measured refresh rate, plus a separate unloaded-visible-content metric. Smooth placeholders alone do not pass.
- Preserve current memory budgets: ≤50 MB post-GC growth over two-minute scrolling and return within ±10 MB after lightbox stress. Also record gateway RSS/cache occupancy and long-session plateaus.
- Preserve the NAS caps of two list calls and eight aggregate media calls unless a separately measured change establishes a better safe configuration. Count abandoned/speculative work as load, even when it belongs to an earlier filter.

Every tranche should ship with targeted behavioral regression checks and comparable before/after artifacts. Keep only changes that improve the intended journey without materially worsening cold paths, tail latency, memory, media correctness, or NAS pressure.

## Product decisions to record during implementation

The present PRD treats several policies as fixed: trailing-only scroll fetching, one list request after axis drag, clearing pages on filter change, and no gateway list-page cache. These are design choices rather than unavoidable platform limits.

Proceed first with the improvements above that remove waste and overlap independent work. If repeated filter/space returns still dominate latency, evaluate a small, account/space/filter-scoped frontend snapshot cache with explicit freshness, total memory budget, and background revalidation. A gateway list-page cache or persistent thumbnail cache is a later option only with measured benefit and explicit freshness/authorization semantics. Never combine buckets from one revision with item offsets from another without reconciliation. Refresh detection should consider bucket distribution and relevant metadata, not just unchanged total item count.

There is no current evidence requiring a new framework, state library, service worker, database index, or higher NAS concurrency to begin this work.
