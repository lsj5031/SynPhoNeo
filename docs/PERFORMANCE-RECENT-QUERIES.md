# Recent query reuse — 2026-09-27

Implemented the first experiment from [PERFORMANCE-NEXT.md](PERFORMANCE-NEXT.md): returning to a recently used filter, keyword, or folder can reuse its already loaded metadata. Filter transitions still close the lightbox and scroll to the top. This tranche intentionally keeps that existing navigation contract rather than adding per-query scroll restoration.

## Behavior and limits

- Each grid engine retains at most three inactive query snapshots, each containing its bucket layout inputs and loaded pages together. The active result and snapshots share the existing 40-page budget; oldest inactive snapshots yield first. This is per engine, not a new app-wide budget.
- Reuse lasts at most 30 seconds from original query start, capped by the engine refresh interval. Returning or refreshing unchanged buckets does not renew this deadline. Missing pages still load through the existing two-slot scheduler.
- Cache keys include effective filters, folder/recursive mode and space. Set-valued filters are canonicalized. Layout is recomputed for current density/width. Space changes discard history.
- Expired snapshots take the ordinary loading path. Failed requests, explicit recovery, changed bucket distributions, session invalidation and close discard history. Incomplete initial bucket loads, in-progress bucket refreshes, and short-page recovery are not archived. A partial cache with known buckets can be reused and fetch missing pages normally.
- The shared viewport hook synchronously listens for auth/account/session-epoch changes, so batched filter changes cannot restore history from the previous session. History is disabled during login expiry and while unauthenticated. Same-session active-view behavior remains as before.
- This permits bounded stale results within the 30-second window. The NAS API does not provide a transactional bucket/page revision; the snapshot preserves the engine's existing generation and short-page consistency rules, not a new guarantee against concurrent NAS mutations. It is not persisted and does not create a gateway list cache.

## Evidence

These measurements describe the query-reuse tranche (`d20f87c`), not a rolling current-build status. The separate 18-assertion fixture smoke can be repeated with `pnpm --filter synphoneo-web test:smoke` after building; see [OPERATIONS.md](OPERATIONS.md).

The repeatable fixture browser comparison is [web/test/performance/recent-queries.mjs](../web/test/performance/recent-queries.mjs). It serves two production builds on isolated loopback ports, intercepts all API requests, rejects external calls, and uses a separate browser context per build. No NAS login or live cache changes occur.

Baseline: saved commit `9e5fe55`, production asset `index-Bc2yPL_y.js`. Current: asset `index-CrBCmvrB.js`. Chrome, 1280×800 viewport; each bucket/count/list response delayed by 250 ms. Thirty A→keyword→A round trips per build. The timer starts immediately before the actual Enter action and ends after the expected thumbnail decodes plus two animation frames. It includes browser automation overhead and is not INP or physical display presentation.

| Query-return metric | Baseline | Recent reuse |
|---|---:|---:|
| Median readiness | 295.9 ms | 30.0 ms |
| Sample p95 readiness | 312.2 ms | 32.0 ms |
| Metadata requests across 30 returns | 60 | 0 |
| Folder 1→2→1 return metadata requests | 2 | 0 |
| Browser errors | 0 | 0 |

[Raw samples](performance/recent-queries-2026-09-27.json). These controlled results establish removal of repeat metadata waits; they do not predict live-NAS p95. First visits and expired queries still pay normal NAS latency. The two builds were run sequentially; a deployment campaign should alternate builds and cache conditions to control drift.

Validation: all **409 web unit tests** passed, including 16 engine history regressions and four UI session-transition cases. Web typecheck, lint, and production build passed. The existing built-app smoke also passed all 18 assertions covering scrolling, lightbox transitions and page edges, rapid repeats, folder activation, and retained views; no browser errors or failed requests occurred. The compressed JS/CSS estimate is 87.76 kB, about 0.50 kB above the previous build. No gateway or dependency changes.

To reproduce after building the two revisions into separate directories:

```sh
node web/test/performance/recent-queries.mjs BASELINE_DIST CURRENT_DIST /tmp/recent-queries.json
```

Use `recentQueries: 0` on a test engine to disable history for focused comparisons. No user-facing tuning controls are added. Further work remains measurement-led: live query-return traces, slower-link prefetch behavior, then multi-user queue contention as described in the next-work plan.
