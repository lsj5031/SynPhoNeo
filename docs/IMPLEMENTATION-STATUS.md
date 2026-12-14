# Implementation Status

> **Historical record.** This document describes the web + gateway version, which was removed in `42a0cd5`. The `web/` and `gateway/` paths it names no longer exist; the app is now the native client in `client-nsh/`.

Release scope against PRD §3 and §5.5. “Implemented” describes the code path;
it does not imply a fresh acceptance run against a populated NAS. See
`ACCEPTANCE.md` for environment-specific validation limits. The performance
implementation and current verification evidence are recorded separately in
[`PERFORMANCE-IMPLEMENTATION.md`](PERFORMANCE-IMPLEMENTATION.md).

| Feature | Status | Notes |
|---|---|---|
| Shared-space browsing | Implemented; real shared-library acceptance pending | API prefix routing includes metadata, media, and EXIF. The available test account has no shared content. |
| Video thumbnails and playback | Implemented; transcoded playback acceptance pending | Streaming falls back to original download. Media responses stream through the gateway and forward byte ranges. |
| Remember view, position, and filters | Implemented | Restored state remains client-side. |
| Timeline month ticks and density bars | Implemented | Covered by unit tests; see `ACCEPTANCE.md` for live measurement limits. |
| Photo/video type filter | Implemented | Timeline All / Photos / Videos controls send `itemType`, persist the selection, and yield to keyword-exclusive search. Folder browsing stays independent. |
| Complete folder enumeration | Implemented; live pagination acceptance pending | Facet and tree reads enumerate pages to an empty response and coalesce compatible pending work. Nonzero-offset/EOF behavior is fixture-tested but not yet live-NAS verified. |
| Focal length, aperture, shutter, and ISO ranges | Deferred | No range controls or gateway filter fields are shipped. Add only after confirming the DSM predicates and intended release scope. |
| Unknown faces and cameras | Deferred | No explicit unknown-value controls or verified NAS predicates are shipped. |
| Grid directional keyboard navigation | Deferred | Lightbox arrow navigation is implemented; it is not grid navigation. |
| Service Worker thumbnail cache | Deferred | The release uses HTTP thumbnail caching and the bounded gateway thumbnail cache; PRD §6.4 says to rely on HTTP caching first. |
| Album filtering | Withdrawn for this DSM build (D31) | Facets omit albums and non-empty album filters are rejected because the tested API silently ignores them. |

Deferred means the feature is not represented as shipped. Do not infer unknown
facet values or apply client-side filtering as a substitute for verified NAS
semantics.
