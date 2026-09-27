# Performance runner campaign inputs

Run from `tools` after building it:

```sh
pnpm run build
node dist/perf/measure.js first-screen --config /path/to/campaign.json --runs 3 --out /tmp/perf-campaign
```

Reuse an authorized campaign session through `SPN_SESSION_COOKIE` (a credential: never log or commit it). Without that variable the runner retains its existing gateway login behavior.

`pnpm test` runs pure unit tests, including campaign config validation, without Chrome or NAS credentials. Run the browser probes explicitly with `pnpm --filter synphoneo-tools test:perf-browser` from the repository root. These tests use local browser fixtures and never log in. They require Chrome/Chromium and fail if it is unavailable; set `SPN_PERF_CHROME` to its executable when the local macOS candidates are unavailable. The `perf-browser` project is separate from the live-NAS `integration` project.

A campaign must explicitly identify the deployed build, measurement hardware, library, gateway cache state, viewport, view, and fixture expectations. Replace every example value with the actual campaign values; the runner does not infer or verify a build label or gateway cache state.

```json
{
  "webUrl": "https://photos.example",
  "gatewayUrl": "https://photos.example",
  "build": "deployed revision and dirty-tree/build identifier",
  "hardware": "browser host and NAS model",
  "library": "fixture revision, item count, and media mix",
  "gatewayCache": "warm relevant data; caller established",
  "width": 1920,
  "height": 1080,
  "activeView": "timeline",
  "fixtures": {
    "totalCount": "约 200 项",
    "dateCount": "约 100 项",
    "cameraCount": "约 50 项",
    "dateFrom": "2024-01-01",
    "dateTo": "2024-12-31",
    "camera": "Fixture camera",
    "axisYear": 2020,
    "middleYear": 2022,
    "recentYear": 2024,
    "reentryScrollTop": 10000,
    "initialIds": ["101"],
    "dateIds": ["102"],
    "cameraIds": ["103"],
    "axisIds": ["104"]
  }
}
```

The ID lists contain expected visible asset IDs for the initial, date-filter, camera-filter, and axis-landing results at the configured viewport. Counts are exact displayed strings. Expectations prevent the previous or hidden result set from satisfying readiness. Folder campaigns additionally supply `fixtures.folderId`; axis, filter, and interleaved-axis journeys require the timeline. Each fresh navigation seeds the requested view and resets remembered filters/positions in the isolated browser profile.

Artifacts wrap the journey data with campaign conditions and browser cache state. Visible timing fields are milliseconds from the action on the page clock: `feedbackMs`, `firstPreviewMs`, `visible90Ms`, `fullVisibleMs`, and lightbox `fullQualityMs`. Null means that milestone was not observed. Feedback records the first observed change to scroll, visible IDs, filter chips, count, or lightbox presence; it is not an INP measurement. Successful photos require load, decode, visibility, and two animation frames to provide a paint opportunity. This does not prove physical display presentation. Failed photos remain failures and cannot complete the successful-photo budget.

Network response timings are separate evidence. No resource entry during cached re-entry is not by itself proof of zero NAS activity: correlate the recorded wall-clock interval with gateway logs. Failed runs are saved; completed first-screen, axis, and filter repetitions are persisted individually. Use a distinct output directory for each campaign. `bundle --dist /path/to/web/dist` measures compressed build bytes, not HTTP transfer bytes.

`drag-frugal` follows the current axis contract: zero list starts during the five-second drag, then successful completion of every visible landing page without another gesture. It ends the sweep at `fixtures.axisYear` and checks `axisIds`. The artifact separates visible page requests, deferred overscan, early overscan, and other metadata. Duplicate visible page requests fail; crossing a page boundary permits one request per distinct required page. Fully cached landing may need zero requests. Overscan must start after all missing visible pages have been admitted, but may overlap their responses. A bounded one-second tail records deferred work after readiness.

The drag probe captures fetch POST offsets, response completion, and asset-to-offset mapping in the isolated measurement page. It marks drag start/release from actual pointer events. Its aggregate browser list concurrency check includes items, buckets, count, facets, and folders, including calls already active at drag start. This is browser admission evidence only: the gateway's aggregate NAS list semaphore cap of two still requires correlated gateway logs. The response-clone instrumentation adds measurement overhead and should be held constant across compared runs.

Scroll artifacts retain a visible-content sample every 100 ms, plus initial/final samples, independently of the animation frame loop. Each records visible loaded/pending/failed counts and ratios, plus whether axis dragging was active. The previous per-frame readiness probe is stopped before scrolling, so it does not add a hidden decode scan on every frame. The scroll summary reports time-weighted loaded, pending, failed, blank-viewport, and total unloaded fractions; the longest sampled interval with pending cells; actual maximum sample gap; and sampled axis-drag exposure. Empty viewports count as unloaded. These are sampled estimates, with left-sample weighting over actual elapsed intervals, not frame-exact durations. Each interleave scroll burst retains its samples and summary too. They expose smooth scrolling through placeholders without imposing a requirement that every frame be fully loaded during rapid axis scrubbing.
