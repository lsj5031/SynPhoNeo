# Further performance work

> **Historical record.** This document describes the web + gateway version, which was removed in `42a0cd5`. The `web/` and `gateway/` paths it names no longer exist; the app is now the native client in `client-nsh/`.

Updated 2026-09-27, after the scheduling/cancellation/media pass. The user reports that the current local app feels much faster. That is useful qualitative feedback, not a measured speedup. [PERFORMANCE-IMPLEMENTATION.md](PERFORMANCE-IMPLEMENTATION.md) records what shipped and its verification; [PERFORMANCE-PLAN.md](PERFORMANCE-PLAN.md) preserves the original review.

The next goal is to make repeated browsing feel immediate, keep visible photos ready on slower links, and preserve responsiveness when the NAS is busy. Start with the existing engine, caches and request telemetry. Each candidate below is an experiment with a retention criterion, not a commitment to add another cache or scheduler.

## 1. Establish the current baseline

Use the production build, the same browser host and viewport, and a representative library on the intended NAS. Record the build revision, dirty state, NAS/Photos versions, network route and media mix. Follow the [runner guide](../tools/src/perf/README.md); its browser fixtures verify measurement behavior but do not measure NAS performance.

Measure these cache states separately:

- Cold browser and cold relevant gateway data, using an isolated gateway with its own session files and caches.
- Cold browser and warm relevant gateway data.
- Warm browser and warm gateway, including retained view and decoded lightbox returns.

Do not clear the user's live caches or share a writable session-store file between gateway processes. Keep one authorized campaign session and preserve failed runs. Three repetitions are a smoke check only. Start with at least 30 repetitions per cheap representative interaction, report sample count and dispersion, and increase the count if tail estimates remain unstable. Expensive cold runs can have fewer samples, but must not be presented as a reliable p95.

Prioritize first screen, a new filter, A→B→A filter return, timeline↔folder return, sustained scrolling, axis page-boundary landing, cached lightbox navigation, and video playback alongside browsing. Capture:

| Signal | What it distinguishes |
|---|---|
| Feedback, first preview, 90% visible photos, full visible completion | A responsive control versus usable content |
| Selected XL decode and first decoded video frame | Media readiness versus request completion |
| Queue wait, upstream duration, cache hit/miss and cancellation | Local scheduling versus DSM/network delay |
| Time-weighted unloaded viewport fraction and longest pending interval | Smooth scrolling through placeholders versus photos |
| Long tasks, interaction latency, browser heap, gateway RSS/cache occupancy | Main-thread stalls and resource growth |
| NAS call count, speculative bytes, cancellations and errors | Speed bought by extra work or reduced reliability |

The current overlapping page/count startup also needs a serial-versus-overlapped comparison on the target NAS. Use a temporary experiment switch or a separate comparison checkout, keeping all other behavior constant. Both calls running together may increase DSM service time on slower hardware. Retain overlap only when useful-content timing improves without a material tail-latency or load regression.

Use the original plan's budgets as provisional goals: ≤100 ms p95 control feedback, ≤150 ms p95 cached/retained content when no network is required, and the existing ≤1.5 s first-screen/axis and ≤2 s filter goals with explicit cache-state labels. Calibrate cold-path expectations against actual NAS service times.

## 2. Ranked experiments

Experiment A has an initial implementation: a 30-second bounded query history, a controlled browser comparison, and remaining live-NAS measurement limits. It preserves scroll-to-top on filter changes; per-query scroll restoration remains deferred.

### A. Restore recent result sets without another cold wait

**Trigger:** repeated A→B→A filters, folder selections or space returns account for meaningful user-visible waits despite warm media caches.

**Smallest experiment:** retain a small number of frontend result snapshots using the existing page-cache machinery. Key by session/account, space, effective filter, folder/recursive mode and result order. Start with a total item/byte budget shared across snapshots rather than multiplying today's per-engine allowance by the number of histories. Preserve the scroll anchor alongside buckets and loaded pages.

A snapshot must carry the bucket layout and pages from the same query generation. Revalidate on return according to an explicit freshness rule, discard on auth changes, and reconcile changed distributions or removed items before treating old offsets as current. If stale content is shown, define its UX and invalidation behavior first. Current PRD rules clear pages on filter changes; update those rules and tests together.

**Keep when:** repeated returns reach useful content near the warm retained-view budget and avoid duplicate reads, with correct authorization/freshness and bounded memory. Reject if stale result flashes, heap growth or revalidation churn outweigh the gain.

**Touchpoints:** `web/src/features/timeline/engine.ts`, `pageCache.ts`, timeline/folder view ownership and app session transitions.

### B. Tune prefetch distance to actual consumption

**Trigger:** traces show pending visible thumbnails during normal scrolling, or many prefetched XL images are downloaded but never used on slower links.

**Smallest experiment:** compare a few fixed directional overscan and neighbor budgets using existing controls before adding adaptation. If one setting cannot serve both slow and fast browsing, adjust only within narrow bounds using recent scroll direction/speed and observed page/media readiness. Honor data-saving preferences where available; browser connection hints alone are not a reliable throughput measurement.

Keep selected images and visible metadata first. Rapid reversals should cancel obsolete speculative work; hidden tabs and closed lightboxes should stop it. Avoid speculative originals/video, and distinguish warmed HTTP cache from decoded-image memory. A new algorithm must beat the current bounded directional policy.

**Keep when:** unloaded-visible time and page-edge waits fall without a material increase in unused bytes, NAS calls, memory or foreground latency. Test slow links, rapid reversal, large photos and slideshow boundaries.

**Touchpoints:** `engine.ts`, `TimelineGrid.tsx`, `FolderGrid.tsx`, `Lightbox.tsx` and the scroll coverage artifacts.

### C. Make contention fair across tabs and users

**Trigger:** gateway queue time rises sharply with two browsers, while upstream service time alone does not explain the slowdown. Optional facet/tree work may still enter ahead of a new visible request even after cancellation improvements.

**Smallest experiment:** add a narrow foreground/background distinction at shared queue admission only if logs show this contention. Promote a shared request when a foreground consumer joins it. Preserve FIFO within a class and bound starvation through aging or a small fairness rule. Measure multiple sessions separately from multiple tabs sharing one session.

Retain the existing caps of **two list calls and eight aggregate media calls**, plus the long-transfer admission limit. A reservation can protect thumbnails but must not leave long transfers unable to progress. Raising caps is a separate NAS-capacity experiment, not the default fix.

**Keep when:** foreground p95 improves under contention, all consumers continue to make progress, and upstream errors, aggregate load and cancellation leaks do not increase.

**Touchpoints:** `gateway/src/semaphores.ts`, `sharedFlight.ts`, `dsm/client.ts` and media admission.

### D. Share folder metadata only after fixing result contracts

**Trigger:** cold folder entry repeatedly pays for equivalent root reads or very large expansions cause long tasks.

**Implemented 2026-10-03:** facet and tree reads now use the same 1,000-row pages, advance by raw row count, and continue to an empty response. Compatible pending enumerations share work within the same DSM client/session/SID/space/parent; completed results do not gain a new cache. Fixtures cover large lists, short pages, cancellation and consumer isolation. Live nonzero-offset/EOF semantics and stable upstream ordering still require NAS acceptance; recorded probes only used offset 0. The extra EOF request and any root-read reduction are not yet measured on hardware.

Profile a realistically expanded tree before virtualizing it. If DOM/rendering dominates, flatten only expanded rows and reuse existing virtualization patterns. Preserve focus, keyboard navigation and restored selection. For facet search, profile normalization and filtering before introducing workers or indexes.

**Keep when:** root call volume or interaction long tasks fall, with complete results and unchanged keyboard/accessibility behavior.

**Touchpoints:** gateway facet/folder routes, `FolderTree.tsx`, `DimensionPopovers.tsx`.

### E. Consider persistent thumbnail storage for repeated cold visits

**Trigger:** browser HTTP caching plus the in-memory gateway LRU still causes substantial repeat NAS thumbnail generation after gateway restarts or across clients.

**Smallest experiment:** an optional, bounded gateway disk cache for thumbnails on suitable storage. Authenticate before lookup, preserve authorization/space/session scope, key by asset revision and size tier, write atomically, and specify expiration, eviction and corrupt-entry recovery. Measure disk latency and cleanup cost on the deployment storage. Start with thumbnails only; keep originals/video streaming with ranges and backpressure.

A durable cache is not automatically useful: browser cache may already eliminate the request, session-scoped keys may limit reuse, and NAS-hosted cache storage may add contention. A service worker or database is not required to test this hypothesis.

**Keep when:** measured repeated visits/restarts reduce NAS calls and visible readiness enough to justify storage, invalidation and operational costs. Reject if gains disappear under the actual auth/cache scope or normal browser caching.

## 3. Work to keep deferred

- **Gateway list-page cache:** only if repeated identical list reads dominate after frontend retention. Current PRD excludes it. Before implementation, define authorization, freshness, import/delete/reorder handling, and coherent bucket/page snapshots. A TTL by itself does not establish coherence.
- **Asynchronous session checkpoints:** local profiling showed p95 0.140 ms for one session and 0.609 ms for 1,000. Revisit only if deployment storage produces measurable event-loop stalls. Preserve serialized atomic snapshots and durable login/logout semantics; background writes must not resurrect a logged-out session.
- **Bundle splitting/framework replacement:** current JS + CSS gzip estimate is about 87.26 kB. Network/media/DSM behavior is a stronger candidate until a production trace says otherwise.
- **Higher NAS concurrency:** needs an independent throughput/tail-latency experiment on the real hardware. More parallel work can make all requests slower.

## 4. Suggested next delivery

1. Save a reproducible current-build baseline and a two-client contention run, including all failed samples.
2. Pick the largest measured delay: repeated-query waiting → snapshot experiment; placeholder exposure → prefetch experiment; queue waiting → fairness experiment.
3. Compare one change at a time against the same build conditions. For expensive changes, agree a minimum useful improvement beforehand; a suggested screen is ≥15% lower relevant p50 or p95, with no >5% regression in another critical journey, only when those differences exceed run-to-run noise. Correctness, freshness and bounded resources are mandatory regardless of speed.
4. Preserve the artifacts and decision in `docs/performance/`, including an explicit reject/defer result when appropriate. Update PRD contracts and focused regressions with any behavior change.

## Local evaluation without losing the browser state

The established frontend address is **http://localhost:3101**, with the gateway on **3100**. The frontend login hint and preferences use origin-scoped localStorage, so changing the frontend port can show a login screen even though cookies are shared across ports on the same hostname. Keep the hostname and port stable; an expired gateway/NAS session can still require login.

For the current production-style trial, from the repository root:

```sh
pnpm build
# Terminal 1; node reads the existing ignored environment file.
PORT=3100 WEB_DIST_DIR="$PWD/web/dist" node --env-file=.env.nas gateway/dist/main.js
# Terminal 2; preview inherits the configured /api and /health proxy to 3100.
pnpm --filter synphoneo-web preview --host localhost --port 3101 --strictPort
```

The existing gateway session secret/store paths are stable across source and built entry points. Reuse them for the normal local app; use separate paths for isolated benchmarks. Stop the prior gateway gracefully before replacing it, and never start two writers against one session file.
