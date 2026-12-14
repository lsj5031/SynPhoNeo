# Performance implementation — 2026-09-27

> **Historical record.** This document describes the web + gateway version, which was removed in `42a0cd5`. The `web/` and `gateway/` paths it names no longer exist; the app is now the native client in `client-nsh/`.

Implemented against the existing working tree (base `969d32a`), preserving earlier feature changes. The plan is [PERFORMANCE-PLAN.md](PERFORMANCE-PLAN.md). This document distinguishes shipped mechanisms from measured performance; historical `PERF.md` timings are not current-build acceptance.

## Implemented

| Area | Result |
|---|---|
| Boot and retained views | Views mount on first activation, retain position/pages afterward, and suspend inactive/hidden networking. Unchanged facet reconciliation/filter identities no longer reset the timeline. |
| Timeline, folder and keyword loading | Target-page metadata overlaps bucket/count work under a two-request engine budget. Refresh detects changed bucket distributions, not only changed totals. |
| Scrolling and axis landing | Ordinary scrolling schedules visible pages without requiring a complete pause. Visible pages precede bounded directional overscan. Axis scrubbing cancels work; release fills every visible page before deferred overscan. |
| Cancellation | Abort propagates through browser JSON calls, re-login waits, gateway request lifetime, queue admission, and upstream DSM calls. Retry and short-page recovery are generation-aware. Shared loads remain alive while another consumer needs them. |
| Lightbox | Initial/isolated selection requests XL promptly; prefetched decoded images bypass the rapid-navigation settle delay. Neighbor requests overlap across transitions, use low priority, and promote the selected image. One directional metadata page is prepared near an edge. Grid preview tier is reused. |
| Cache behavior | EXIF has a bounded session LRU and stale-session protection; gateway facets have bounded LRU retention and expired-entry cleanup. Filter IDs are canonicalized. Oversized thumbnails cannot exceed the byte budget. Authenticated `Item.get` can recover media metadata evicted from the gateway side cache. |
| Video and downloads | Streaming uses the probed supported `high` quality. Concrete missing-rendition HTTP 404s are remembered briefly per session/space/item revision. Long streams have an additional admission gate, retaining the aggregate media cap and leaving foreground thumbnail capacity at default settings. Ranges/backpressure remain supported. |
| Rendering | Cell props/memoization avoid unrelated cell rendering; the chip bar subscribes to its selected fields. Media namespace cookie parsing is cached and invalidated by local authentication transitions. |
| Observability | DSM logs separate queue and upstream durations; cache events distinguish hits, shared flights, misses and wait duration. No credential or full parameter values are added to logs. |
| Measurement | Active inner panes and expected result IDs drive measurement. No-op scrolling fails. Successful image decoding and a paint opportunity are measured separately from network completion and failed media. Cached transitions use real action timestamps. Each campaign declares its deployment, library, hardware, viewport and cache state. |
| Static delivery | The Vite build emits gzip/Brotli JS/CSS sidecars; the gateway serves them with negotiated encoding and immutable fingerprinted-asset caching. HTML revalidates. |

## Validation

These counts and sizes describe the first implementation tranche (`9e5fe55`), not the current suite. The fixture browser smoke is now reproducible with `pnpm --filter synphoneo-web test:smoke` after building the frontend; see [OPERATIONS.md](OPERATIONS.md).

Before implementation, all 671 unit tests passed. Integrated workspace typecheck, lint and production build pass. Final unit results total **742 tests** (57 tools, 296 gateway, 389 web); the final full web run includes the visibility, re-login and stale-bucket race regressions. The old real-time TTL test is now deterministic under parallel load. Chrome-dependent measurement tests live in an explicit project: all 12 pass, while the default unit command requires no browser. The independent targeted review cleared all findings after verifying both successful recovery and bounded terminal failure.

The built-app browser smoke passed 18 assertions: actual scrolling, decoded XL navigation, bounded rapid repeat (198 repeat events produced 5 XL requests), one edge metadata fetch, crossing the page boundary, close cleanup, lazy folder activation and retained timeline return. No page/console errors, failed/external requests, or login calls occurred. This uses intercepted frontend DTO fixtures; it is not a NAS benchmark. [Sanitized browser evidence](performance/browser-smoke-2026-09-27.json).

A bounded real-NAS route campaign passed with one remembered-device login, 12 upstream calls and explicit logout. It verified `Item.get` recovery of evicted side metadata, immutable thumbnail delivery, a cache hit with zero additional NAS calls, rejection of oversized cache retention, correct 1 KiB video ranges, short fallback knowledge, and JSON cancellation releasing its list slot. First Streaming→Download range: 487 ms; repeated range with known-missing rendition: 72 ms. These are individual observations, not p50/p95 claims. [All samples and calls](performance/gateway-live-2026-09-27.json).

Production static delivery was checked through the built gateway: both encodings decompress exactly to each original JS/CSS file; hashed assets return immutable caching and HTML returns `no-cache`.

The frontend's compressed build size grew from 84.09 kB to approximately 87.26 kB JS + CSS in Vite's gzip estimate. This is a small code-size cost for scheduling/cancellation correctness; it is not a measured network-transfer or rendering regression.

## Deliberate limits

- No framework, database, service worker or new runtime dependency was added. NAS concurrency is not increased.
- Root-folder reads remained separate in the first tranche. The October 3 follow-up unifies their pagination contracts and shares pending enumeration; live-NAS pagination acceptance remains outstanding.
- Large expanded-tree virtualization, persistent thumbnail storage, and gateway list-page caching remain measurement-dependent proposals from the plan. Existing list freshness behavior is preserved.
- Session login/logout persistence remains synchronous. Local synthetic checkpoint profiling (200 measured samples after 20 warmups) found p95 0.140 ms for one session and 0.609 ms for 1,000 sessions, max 1.779 ms. These local-storage results do not justify complicating durable writes; NAS-mounted storage remains unmeasured. [Profile and raw samples](performance/checkpoint-profile-2026-09-27.json).
- A local browser fixture proves frontend behavior, not NAS performance. The bounded NAS route check proves the checked routes, not a complete cold/warm p50/p95 campaign. The proposed serial-versus-parallel metadata comparison was not run: the campaign had already logged out before that additional experiment was requested, so no extra login was attempted. Parallel startup remains a hardware-performance hypothesis despite its tested request-order/cancellation behavior.
- Aborting an HTTP request releases application resources but cannot prove DSM stopped internal computation.
- Browser decode plus animation frames provides a paint opportunity, not physical display presentation. DOM feedback timing is not INP.

## Follow-up

The user reports noticeably faster local browsing after this pass. That feedback is qualitative; a full latency baseline remains outstanding. [PERFORMANCE-NEXT.md](PERFORMANCE-NEXT.md) prioritizes further experiments, defines measurement/retention gates, and records how to run the built app on the original frontend port without losing origin-scoped browser state.

### 2026-10-03 correctness and UX follow-up

Lightbox page demand now releases on navigation/close while preserving other
consumers; edge speculation uses its own cancellable demand. Visibility changes
stop settling, neighbor/EXIF requests and video playback. Native modal dialogs
provide inert backgrounds and focus restoration, with re-login above the viewer.
Native video controls expose seek, audio and pause. Timeline type selection is
persisted and temporarily ignored in keyword search. Folder enumeration now
uses shared pending paginated reads; see the live-NAS qualification in
[PERFORMANCE-NEXT.md](PERFORMANCE-NEXT.md#d-share-folder-metadata-only-after-fixing-result-contracts).

Integrated validation: **797 unit tests** (60 tools, 318 gateway, 419 web),
workspace typecheck/lint/build, and all 18 production fixture smoke assertions
passed. Focused Chrome fixtures checked 14 type-filter journeys and 12 lightbox
lifecycle/media assertions, including actual video playback/seek and synthetic
visibility transitions. The prior rapid-navigation reproduction started three
metadata pages after close; the corrected run started none. These are behavior
checks, not new NAS latency measurements. JS + CSS gzip estimate is **88.81 kB**.
No runtime dependency or NAS concurrency increase was added.

## Reproduce

```sh
pnpm typecheck
pnpm lint
pnpm test
pnpm build
pnpm --filter synphoneo-tools test:perf-browser
```

For production performance campaigns, use the explicit inputs in
[tools/src/perf/README.md](../tools/src/perf/README.md). Use an isolated gateway
for cold-cache measurements and a single authorized session across a campaign;
do not clear a shared user's caches or use repeated login attempts to collect
samples.
