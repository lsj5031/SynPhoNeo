# API_MAP.md — Synology Photos API ground truth for SynPhoNeo

**Probe kit:** `tools/src/probes/` (PRD §9 #1–12 + research/synology-foto-api.md §16, 31 probes).
**First full run:** 2026-09-07T13:23Z against the REAL NAS, test account **`SynPhoNeo`** (NAS_ACCOUNT in `.env.nas`; the round-1 text incorrectly said `synphoneo_test` — corrected 2026-09-08), serial calls, read-only (the only writes: the two mission-sanctioned FileStation operations — CreateFolder empty-folder fixture `zz-probe-empty`, plus one probe image, exact-path-deleted after probing). 56 recorded calls, p50-class timings per call in the session log `.fixtures/probe-runs/2026-09-07T13-23-02-390Z/`.

**Populated re-run (this document's current state): 2026-09-08** — three sanitized runs after the index completed (20,066 files / 20,066 Photos items — per D29 the 3 live pairs never merge on this build, so every seeded file is one item — verified via File Station at the D18 root `/home/Photos`): main kit **78 calls** (`.fixtures/probe-runs/2026-09-08T07-54-09-465Z/`), gap-closer follow-up **26 calls** (`…08-03-59-976Z/`), D12-boundary **3 calls** (`…08-08-38-120Z/`). Every §9 row was then determined except two classes explicitly marked below at the time: **AWAITING-FACET-RECOMPUTE** and **AWAITING-MANUAL-FIXTURES** — both since RESOLVED by the 2026-09-10 final-delivery refresh (next paragraph).

**Final-delivery refresh (2026-09-10) — the two AWAITING classes above are RESOLVED, and both traced to tooling, not the NAS:**
- **Facet VALUES were populated all along** (camera 5 / lens 4 / time 116 buckets in the raw fixture since the 2026-09-08 run). The "0 entries" reads were a **probe-printer bug**: facet entries arrive as BARE arrays, but the summary only unwrapped `{list:[…]}` envelopes (fixed in `p_facets` 2026-09-10). Determined shapes + the AND/OR intersection matrix with real facet ids are recorded in §4.3 + `filter-matrix-counts.json` (2026-09-10 run `.fixtures/probe-runs/2026-09-10T04-37-29-315Z/`).
- **EXIF-offset verdict determined** (2026-09-10 re-probe of a fresh probe image): DSM does **NOT** subtract `OffsetTimeOriginal` — `time` is the `DateTimeOriginal` wall time encoded as UTC (§4.12), consistent with D12.
- Library total moved 20,066 → **20,067 → 20,068** across the 2026-09-09/10 sessions (probe-image uploads; each exact-path-deleted after its probe).

> 📌 **History (round-1 diagnosis corrected):** the 20,066 seeded files were on disk all along, but the seed had gone to **`/home/Photo`** while this DSM's Photos app indexes the test account's **`/home/Photos`** — every empty round-1 Photos API response was CORRECT (DSM healthy; the earlier "stalled indexer" diagnosis was wrong). The tree was relocated to `/home/Photos` on 2026-09-08 via a FileStation.Rename root swap (D18, PRD §13; CopyMove is 400-broken for this account — see §4.11); per-year File Station counts re-verified exact at the new root. The populated re-run (2026-09-08, see above) replaced every index-dependent row.
> Fixtures in `gateway/test/fixtures/` are overwritten by re-runs (sanitized — no sid/did/password/TOTP anywhere).

---

## 1. Version map (`SYNO.API.Info` query, probe run 2026-09-07, 1117 ms)

Every whitelisted API (PRD §8.2) + tooling APIs. All Photo APIs live on `path=entry.cgi` with `requestFormat=JSON`. No API is missing from this build (nothing had to be dropped from the whitelist).

| API | maxVersion | Used by gateway at |
|---|---|---|
| SYNO.API.Auth | 7 | login/logout at **6** (recipe-verified) |
| SYNO.Foto.Browse.Item | 7 | 7 |
| SYNO.Foto.Browse.Timeline | 6 | 6 |
| SYNO.Foto.Browse.Folder | 2 | 2 |
| SYNO.Foto.Browse.Album | 5 | 5 |
| SYNO.Foto.Browse.NormalAlbum | 4 | — (via Album list) |
| SYNO.Foto.Browse.ConditionAlbum | 4 | — (via Album list) |
| SYNO.Foto.Browse.Person | 3 | 3 |
| SYNO.Foto.Browse.RecentlyAdded | 6 | probe only (bucket candidate) |
| SYNO.Foto.Browse.Unit | 3 | thumbnail-readiness monitor (`get_thumbnail_status`) |
| SYNO.Foto.Browse.Diff | 7 | probe only (P1-optional) |
| SYNO.Foto.Search.Filter | 4 | 4 |
| SYNO.Foto.Search.Search | 7 | 7 |
| SYNO.Foto.Thumbnail | 2 | 2 |
| SYNO.Foto.Streaming | 2 | 2 (P1/video) |
| SYNO.Foto.Download | 2 | 2 |
| SYNO.Foto.UserInfo | 1 | probe/session check |
| SYNO.Foto.Favorite | 2 | NOT whitelisted (no product need) |
| SYNO.FotoTeam.* mirror | Item 7 · Timeline 6 · Folder 2 · Search.Filter 4 · Search.Search 7 · Thumbnail 2 · Streaming 2 · Download 2 | space=shared routing |
| SYNO.FileStation.Info / List / CreateFolder / Delete / Upload / Rename | 2 / 2 / 2 / 2 / 3 / 2 | tools only (Upload pinned at **v2** — v3 breaks `overwrite` with error 414 on this build) · **`CopyMove` is UNUSABLE for this non-admin account: `start` → 400 on every documented param shape (plain/quoted JSON arrays, scalar, GET+form+JSON-body transports, v1/v2/v3, with/without overwrite, any destination incl. same-root), while `Rename` with the identical array encoding works — the 2026-09-08 relocation therefore used a Rename root swap (D18)** |

---

## 2. Login & session (PRD #1 — ✅ determined)

**Recipe (re-confirmed in-kit; runner login 3337 ms via device token, second concurrent login 5223 ms):**

```
POST /webapi/entry.cgi   (form-encoded)
api=SYNO.API.Auth&version=6&method=login&format=sid
  account=… passwd=…                                   → first login adds otp_code + enable_device_token=yes + device_name=SynPhoNeo
  (NO `session` parameter — named sessions 402 on this account)
  device-token login: device_id=<did>&device_name=SynPhoNeo, no otp_code
```

- TOTP windows tried in order **+1, 0, +2** (NAS clock ~30–60 s ahead of this Mac). `tools/src/totp.ts` bakes this in.
- `did` from `enable_device_token=yes` skips OTP on every later login (verified again this run).
- Response `data = { sid, did }` — secrets, never recorded. Logout: `method=logout&_sid=…`.

**Session lifecycle (probed this run):**

| Scenario | Observed |
|---|---|
| Second concurrent login, same account + device token | **Allowed** (5223 ms). Both sessions stayed alive — no 107 interruption, no auto-rejection. PRD §8.4 #7's "DSM may limit concurrent sessions" did NOT trigger with 2 sessions. |
| sid reuse after ITS own logout | **119** (invalid session) — the gateway's session-expiry trigger. Fixture: `error-119-stale-sid.json`. |
| sid reuse after the OTHER session logs out | 119 (sessions are independent). |
| Bogus sid (32×'0') | 119. |

---

## 3. PRD §9 probe table (the M0 deliverable — no empty cells)

| # | 验证项 | Result on this build | Timing | Decision / note |
|---|---|---|---|---|
| 1 | `Auth login` + `enable_device_token`; 2nd login with `did` skips OTP | ✅ Device-token login works; concurrent sessions coexist; logout kills the sid (119) | login p50 3337–4712 ms | none — recipe as planned |
| 2 | `Search.Filter list` facets; rating?; 「未评分」 | ✅ 15 facet keys (§4.3); **`rating` facet value = `[0]` on a fully-unrated library → facet enumerates rating values PRESENT, `0` = unrated**; `count_with_filter rating=[0]`=20,066 (ALL), `[1..5]`=0, `[0..5]`=ALL → **`rating=[0]`=unrated CONFIRMED**. **Facet VALUES DETERMINED (final-delivery refresh 2026-09-10 — see header note): camera 5, lens 4, time 116 buckets; `general_tag` 0 entries (this build exposes no auto year-tags — the tag dimension is honestly empty, `misc-tag-fixture-limitation`); `person` 0 (no faces)** | facet list ~1.2 s; count 0.9 s | 「未评分」 chip viable (rating=[0]); rated-item counts DETERMINED 2026-09-09 (`[0,1,3,5,2,4]`, 5 rated) |
| 3 | `list_with_filter` `time+person+camera+lens` intersection | **`time` honored everywhere with the canonical facet encoding** (JSON array of `{start_time,end_time}` seconds; §4.2 boundary rule). **Single-dim + AND/OR rows DETERMINED (2026-09-10, real facet ids — `filter-matrix-counts.json`): `camera=[180]`=4057 · `lens=[91]`=4011 · `time`(2023-05)=347 · `time+camera`=71 ⊆ min(347, 4057) → AND (intersection) CONFIRMED · `camera+lens`=0 (empty intersection, consistent with AND) · `time+camera+lens`=0**; `person`/`general_tag` legs unmeasurable on this account (0 entries — no faces, no tags) | count 0.9–1.8 s; list ~1.5 s | intersection semantics proven; PRD #3 fallback never needed |
| 4 | `list_with_filter` + `album_id` | ✅ **DETERMINED (2026-09-09, Mission Fixture id=9 present):** spellings accepted (`album_id`/`album`/`id` arrays; scalar → **609**) but **SILENTLY IGNORED** — `list_with_filter album_id=[9]` returns the whole library (13-item album → 20+ rows; takentime-desc surfaces album photos first, masking the ignore), `count_with_filter album_id=[9]` → 20067, `Timeline get_with_filter` → 116 full-library buckets. **No album-items method exists** (`Album list_item` → 103 across every version; `Album.get` metadata-only; community docs agree). ⇒ §13 **D31**: album dimension hidden | ~90 ms | gateway: non-empty `albumIds` → 400 (D31); never emit `album_id` |
| 5 | `count_with_filter` same params | ✅ `{count: 20066}` whole-library 915 ms; honors `time` (357/346 — §4.2); **bogus `folder_filter` id is silently IGNORED (returns whole-library count)** | 0.9–1.8 s | 「约 N 项」 viable |
| 6 | `Browse.Timeline get` vs `list_basic_timeline_info_with_filter` buckets | ✅ **RESOLVED — populated shape captured.** `Timeline get` → `data.section[]` = CHUNKS `{offset:0, limit:<noise>, list:[{year,month,day,item_count}]}` — flatten `list[]`, one row per DAY, dedupe by (y,m,d) (mid-index transient duplicates, final state clean). `get_with_filter` honors `time` (2023-05 → months=[2023-05] only, sum 346 = count). `list_basic_timeline_info(_with_filter)` → one row per FILE `{id, owner_user_id, time}` (20,066 rows / 1.7 MB unfiltered; filtered 357 rows — also honors time). `RecentlyAdded get_timeline` = ALL items as ONE synthetic recency day — NOT a bucket source | Timeline get ~1.2 s; basic-info ~2 s (20,066 rows) | **Gateway buckets: `Timeline get(_with_filter)` reading `data.section[].list[]`; fallback chain unnecessary.** Day-entries → month buckets client-side |
| 7 | `Search.Search list_item` + facet param | ✅ keyword `synphoneo` → **count=40 (exactly the 40 seeded `synphoneo_*` files)**; `IMG` → 19,960 (filename matching, broad); `ILCE-7M4` → 0 (**keyword does NOT match EXIF/camera data**). `timeline_group_unit` day/month/year accepted but rows stay PLAIN items (no grouped shape) — keyword mode has NO bucket shape → PRD fallback (single pseudo-bucket from count). **facet param acceptance: D3 keyword-exclusive means keyword requests carry NO facet params — facet ids are only used on the with_filter surface (§3 row 3, DETERMINED 2026-09-10)** | count/list ~0.2–1.2 s | D3 keyword-exclusive unchanged; keyword-mode buckets = pseudo-bucket |
| 8 | `folder_filter` recursion | ✅ **RECURSIVE CONFIRMED:** `folder_filter=[/2023]` → 4008 = Σ 12 month-children exactly. `folder_id=<scalar>` spelling is IGNORED on count_with_filter (whole-library count) — use `folder_filter=[…]` | ~0.9 s/count | 「含下级」 switch viable (PRD §5.4) |
| 9 | `Thumbnail get` `_sid`+`cache_key`; broken xl; headers | ✅ **Full matrix (§4.5):** ready sm/m/xl → HTTP 200 image/jpeg (30/45/66 KB); **NAS sends NO Cache-Control** (gateway sets its own); **stale/wrong cache_key SERVED ANYWAY (200, same bytes)** — stale-key protection is gateway-side only; bad id → 404 text/html; **sub-240px original (200×150): 404 for ALL sizes even when `additional.thumbnail` reports sm/m/xl `ready`** | ready 70–1470 ms (first cold); 404 ~0.2 s | gateway: readiness from DTO (§6.6) AND never trust a NAS error body; tiny originals → broken-image icon fallback |
| 10 | `limit` cap; `offset=20000` p50 | ✅ **No truncation up to limit=5000** (200/500/1000/2000/5000 all honored; 1745–3144 ms). **offset=20000 p50 = 1572 ms** (5 samples, returned 66) vs offset=0 p50 1476 ms → **> 1 s ⇒ §5.3 per-month degradation ENABLED** (PRD #10) | deep-offset p50 1572 ms | §13 D26: degradation on; note the NAS baseline is ~1.5 s regardless — deep offset adds only ~100 ms |
| 11 | 人物 / 相册封面缩略图 | ✅ **Album cover shape captured (2026-09-09):** `Album list +additional=["thumbnail"]` on 「Mission Fixture」 id=9 → `additional.thumbnail.{cache_key,unit_id}` → DTO coverId/coverCacheKey (fixture `album-list.json`, 13 items); Person list → `[]` (no faces — expected, user manual checklist). The album dimension itself is **hidden per D31** (no filter data path) | — | cover addressing re-usable if the album dimension returns (D31 re-enable) |
| 12 | 写方法在白名单外 → 网关 403 | ✅ **Kit-side determination:** the write surface (`Browse.Item set/add_tag/copy/delete/move/rename/remove_tag`, `Album set_*`, …) was enumerated and **never called** (read-only discipline). The gateway's 403-at-whitelist is asserted by gateway-core tests (VAL-GW-007/008) | — | gateway: whitelist-only proxy; NAS-side behavior of writes is intentionally unknown |

**Additional research-§16 probes answered across both runs:** encoding leniency (§4.8), Photos-specific 4xx semantics (§4.9), Diff shapes (§4.10), FotoTeam mirror (§4.11), FileStation surface (§4.12), session lifecycle (§2), keyword surface (§4.4), EXIF-offset probe image re-created + re-probed (§4.12 — sub-240px + generating states answered; the ÷1000 index transient captured live; **offset verdict DETERMINED 2026-09-10: OffsetTimeOriginal is ignored — see §4.12**). Facet VALUES (camera/lens/time/rating) **DETERMINED** — real entry shapes + the AND/OR intersection matrix recorded 2026-09-10 (§4.3; `general_tag`/`person` are honestly 0 entries on this account: no auto year-tags on this build, no faces in the synthetic library). **Album/rating fixtures landed 2026-09-09 and are DETERMINED** (rating facet `[0,1,3,5,2,4]`, 5 rated; album id=9 — §3 rows 2/4/11 + §13 D31). **No pending rows remain in this document.**

---

## 4. Official API reference (probed)

### 4.1 `SYNO.Foto.Browse.Item` (v7) — populated 2026-09-08

- `list` / `list_with_filter`: `offset`, `limit`, optional `folder_id`, `album_id`/`id` (JSON array), `type` (photo|video|live), `sort_by`, `sort_direction`, `additional` (JSON array), filter keys per §4.3. Response `data.list[]` — bare row keys: `id, filename, filesize, time, indexed_time, owner_user_id, folder_id, type`. **`time` = epoch SECONDS, local-wall-clock-as-UTC (D12); `indexed_time` = epoch MILLISECONDS.** `type` ∈ photo|video|live (live pair = 1 item; `type=video` filter returns real MP4 rows).
- `additional.thumbnail` = `{cache_key, sm, m, xl, preview, unit_id}` — statuses `"ready"|"broken"|"generating"`; **`unit_id` is a SEPARATE id space from `item.id`** (e.g. item 260945 ↔ unit 260729) and is what `Download.unit_id` keys on (§4.5). `preview` was `"broken"` on ready items — do not use. **`cache_key` is OPAQUE** — the currently observed shape is `{unit_id}_{unix-sec}` (e.g. `260729_1787960`), but that format is NOT contractual: never parse it, never reconstruct it — echo it verbatim from the row into thumbnail/original URLs (see `library/synology-api.md`; corrected 2026-09-10, final delivery).
- `additional.video_meta` (populated): `{duration (MILLISECONDS), orientation, frame_bitrate, video_bitrate, audio_bitrate, framerate, resolution_x, resolution_y, video_codec: "h264", audio_codec, container_type: "mp4", video_profile, video_level, audio_frequency, audio_channel}`. `additional.video_convert` = `[]` (empty until a transcode exists).
- `additional.exif` (block form): `{aperture, camera, exposure_time, focal_length, iso, lens}` — camera/lens populated for seeded EXIF, other fields empty strings when absent. **`get`/`list` rows carry NO top-level `rating`/`favorite` key** — rating is filter/facet-only on this build.
- `get`: `id=[…]` (array) + `additional` → rows; **bad id → SUCCESS + EMPTY list** (map empty → 404 yourself).
- `get_exif`: **resolved — `id=[<item id>]` (array) → `data.list[] = [{…, exif: [{key, value}, …]}]`** — raw EXIF tag pairs (`Manufacturer`, `Model`, `Orientation`, `Date and Time (original)`, `Lens Model`, …). The scalar-`id` spelling returns `{"list":[]}` (use the array).
- `list_basic_timeline_info` / `_with_filter`: one row per FILE `{id, owner_user_id, time}` (20,066 rows ≈ 1.7 MB unfiltered); `_with_filter` honors `time` (357 rows for 2023-05 window).
- Write methods exist (`set`, `add_tag`, `copy`, `delete`, `move`, `remove_tag`, `rename`) — **FORBIDDEN** for SynPhoNeo (whitelist 403).

### 4.1bis FRESH-UPLOAD INDEX TRANSIENT (live-captured 2026-09-08 — matters for new-import visibility)

A freshly File-Station-uploaded file appears in the Photos index within ~20 s, **but its first-index `time` can be WRONG: real-epoch ÷ 1000** (the fresh tiny item read `time=1685584` = 1970-01-20 for a 2023-06-01 file — captured live twice on 2026-09-08; the same transient ran across the whole library during the 2026-09-08 discovery pass and was corrected in place by the later metadata pass). `additional.exif` is empty strings at that stage too; the metadata pass corrects both. Correction latency is variable, not fixed: the 2026-09-08 capture saw it persist for hours, while the 2026-09-10 re-probe found the fresh upload's `time` already wall-clock-correct at the first poll (~5 min post-upload) — never assume either window. Gateway consequences: a new import can surface with a 1970 `takenAt` (sorts to the very end of the timeline) until DSM's pass fixes it — the 60 s bucket refresh will see the item move once corrected. Do not "fix" the value client-side; display as-is (no fake data) and let the refresh pick up the correction.

### 4.2 `SYNO.Foto.Browse.Timeline` (v6) — bucket API — POPULATED SHAPE RESOLVED 2026-09-08

- **`get` / `get_with_filter` response = `data.section[]`, an array of PAGE CHUNKS:** `{offset: 0 (always, noise), limit: <varies, noise>, list: [{year, month, day, item_count}]}`. The bucket rows are **per-DAY entries nested one level down** — the gateway mapper must FLATTEN `section[].list[]`. On the final 20,066-item library: 190 chunks → 3,082 day-entries, **zero duplicates**, Σ item_count = 20,066 EXACT (per-year sums match the seeded distribution exactly: 2017:300 … 2026:1608).
- **Mid-index transient:** while the index populates, DSM re-snapshots between chunk pages → the same (y,m,d) day-entry can appear in several chunks with GROWING item_counts (observed naive sum 213,768 vs true 20,066). **Aggregation MUST dedupe by (year, month, day) — first occurrence wins.** Final state is duplicate-free (dedupe is identity then).
- **`get_with_filter` honors `time`** with the canonical facet encoding (JSON array of `{start_time, end_time}` epoch-seconds objects). **Boundary rule (proven): the end boundary is DAY-INCLUSIVE at the underlying day-index granularity** — `end=2023-06-01T00:00` scoped to 357 items (346 May + 11 June-1), while `end=2023-05-31T23:59:59` scoped to EXACTLY May (count=346; Timeline months=[2023-05] only, sum=346). **Gateway rule: send `end_time` = last second of the wanted end day** (when facet `time` values are unavailable, compute [month-start 00:00:00, month-end 23:59:59]).
- `list_basic_timeline_info(_with_filter)` (Item v7): one row per FILE `{id, owner_user_id, time}`; filtered = 357 rows (honors the same day-inclusive window). Viable fallback but 1.7 MB unfiltered — prefer Timeline.
- `Browse.RecentlyAdded get_timeline` (v6): returns a `data.section` with ALL items as ONE synthetic recency day-entry (`{day:8, month:9, year:2026, item_count:20066}`) — **NOT a month-bucket source; dropped from the fallback chain.**
- Fixtures: `timeline-get.json` (populated, 366 KB), `timeline-get-with-filter.json`, `item-list-basic-timeline-info(-with-filter).json`, `recently-added-get-timeline.json`.

### 4.3 `SYNO.Foto.Search.Filter` (v4) — facets — DETERMINED (final-delivery refresh 2026-09-10)

`list` → the 15 facet keys on this build: `aperture, camera, exposure_time_group, favorite, flash, focal_length_group, folder_filter, general_tag, geocoding, iso, item_type, lens, person, rating, time`. **Facet VALUES on the populated library (20,066–20,068 items), captured 2026-09-10 (raw fixtures since 2026-09-08):**

- `camera`: **BARE ARRAY** of `{id, name}` — 5 entries: `179 Pixel 5 · 180 Canon EOS R6 · 181 X-T5 · 182 ILCE-7M4 · 183 NIKON D5500` (matches the seeded EXIF exactly; a freshly uploaded item's camera appeared as a new entry within ~2 min of upload).
- `lens`: bare array of `{id, name}` — 4 entries: `78 FE 35mm F1.4 GM · 89 RF 24-70mm · 90 XF 23mm · 91 AF-S DX 18-140mm`.
- `time`: bare array of `{year, month, start_time, end_time}` — **116 month buckets** (2026-08 … 2017-01, every month with items). Bounds are UTC month walls with an INCLUSIVE end-second convention: `start_time` = month start `00:00:00`, `end_time` = month end `23:59:59` (e.g. 2026-08: `1785542400 → 1788220799`) — the same day-inclusive convention as the `time` filter (§4.2/D23); a filter window built from a facet bucket needs no re-normalization, but the gateway still normalizes DTO `to` to 23:59:59 (D23).
- `rating`: value list (not objects) — `[0, 1, 3, 5, 2, 4]` since the manual ratings landed (2026-09-09); enumerates rating values PRESENT in the library, `0` = unrated (D25).
- `favorite: []`, `flash: [0]`, `aperture/exposure_time_group/focal_length_group/geocoding: []`.
- `general_tag`: **0 entries on this build** (DSM exposes no auto year-tags; no user tags exist) — the tag dimension maps to an honest empty DTO and the UI hides it (PRD §0; see `misc-tag-fixture-limitation`). `person`: 0 entries (no faces in the synthetic library).

**Facet entries are BARE ARRAYS — not `{list:[…]}` envelopes.** The historical "0 entries / AWAITING-FACET-RECOMPUTE" rows in earlier revisions were a probe-summary parsing artifact (the summary only unwrapped `{list}` envelopes; the raw fixtures carried the entries all along). Re-runs must parse both shapes (fixed in `p_facets` 2026-09-10).

Entry shapes for dimensions currently 0 entries (Z-REPO-consistent, unverified on this account): `person: [{cover, id, item_count, name, show}]` · `general_tag: [{id, name}]`.

Filter keys for `list_with_filter` / `count_with_filter` / `Timeline get_with_filter` = the same names; values JSON-encoded arrays (`time=[{start_time,end_time}]` — day-inclusive end, `rating=[0,1,2]`, `camera=[182]`, `folder_filter=[…]`).

### 4.4 `SYNO.Foto.Search.Search` (v7) — keyword (exclusive per D3) — surface RESOLVED 2026-09-08

- `list_item`: `keyword` (bare or JSON-quoted both accepted), `offset`, `limit`, `timeline_group_unit` (day|month|year — **accepted but rows stay PLAIN items**; no grouped row shape exists), `additional`. Response `data.list[]` (same row shape as Item list).
- `count_item`: `keyword` → `data = {count}`. `suggest`: `keyword` → `data = {list: []}` (no suggestions for filename keywords).
- **What keyword matches (populated evidence):** `synphoneo` → **40** (exactly the 40 seeded `synphoneo_*` filenames); `IMG` → 19,960 (filename matching, broad); `ILCE-7M4` → **0** — **keyword does NOT match EXIF/camera/lens data.** Surface = filenames (and presumably tags), not metadata.
- Keyword-mode buckets: no bucket/timeline shape exists → PRD fallback (single pseudo-bucket from `count_item`, D3).

### 4.5 `SYNO.Foto.Thumbnail` (v2) / `SYNO.Foto.Download` (v2) / `SYNO.Foto.Streaming` (v2) — populated 2026-09-08

- `Thumbnail get`: params `id` (**thumbnail unit id**, from `additional.thumbnail.unit_id`), `cache_key` (OPAQUE — echo verbatim from `additional.thumbnail.cache_key`; observed shape `{unit_id}_{unix-sec}`, not contractual — §4.1), `type="unit"`, `size` ∈ sm|m|xl, `_sid` in URL — **verified pattern** (kit binary path). **Populated matrix:** ready sm/m/xl → HTTP 200 `image/jpeg` (30/45/66 KB for a 640×480 original; NAS sends **NO `Cache-Control` header** — the gateway sets its own immutable header per §6.4). **Stale/wrong cache_key → HTTP 200 with the CURRENT thumb anyway (key NOT validated server-side)** — stale-key protection is gateway-side only (architecture §3). Bad id → **HTTP 404, body text/html (~12 KB error page)**. **Sub-240px original (200×150): HTTP 404 for ALL of sm/m/xl even when `additional.thumbnail` reports `ready`** — DSM does not upscale tiny originals; the UI shows the muted broken-image icon (still opens the lightbox with the original). Freshly indexed item mid-generation → also 404 text/html (the "generating" state is not distinguishable client-side from missing — rely on the DTO readiness flags). **Size caps (D27, final delivery): each size serves the original downscaled to a bounded box — `xl = min(1280, original short side)` (DSM never upscales; a sub-1280 original's xl is its own dimensions, and sub-240px originals 404 as above); sm/m behave analogously at their smaller boxes — never assume xl == original resolution.**
- `Download download`: **`unit_id` keys on `additional.thumbnail.unit_id`, NOT the item id** — proven: `unit_id=[260729]` → the item's own `IMG_20260828_233734.jpg` (64,664 B image/jpeg); `unit_id=[260839]` (video) → `VID_20260720_204209.mp4` (52,887 B `video/mp4`); the wrong space (`unit_id=[<item id>]`) returns a DIFFERENT file, and `id=<item id>` → HTTP 200 + JSON `{"error":{"code":117}}`. `cache_key` is OPTIONAL (200 without it). Bogus unit id → HTTP 200 + JSON error 117 (NOT a 4xx status — sniff the envelope).
- `Streaming streaming`: `id` (item id AND unit id both accepted — both 404 for an untranscoded video), `quality` ∈ **low|medium|high|mobile — `original` is INVALID on this build (error 120 `errors.name=quality`)**. **Untranscoded video → HTTP 404 text/html for every valid quality** (no rendition exists until DSM transcodes; the official player triggers it on play). The quality ladder/HLS-vs-progressive trace of the official web player was not captured (headless DSM-web drive out of M0 scope) — the PRD §5.2 fallback already covers this: video plays via Streaming; 404 → 「原图」 download (`Download unit_id` works for MP4s). Re-probe at M3 with a video the official player has transcoded at least once. **M3 note (2026-09-10, video-live): the orchestrator's deferred official-player trace remains NOT captured (headless DSM-web drive still out of scope) — the gateway `/api/video/:id` therefore ships the recorded fallback mechanic directly (Streaming → Download unit_id), and the download-matrix video row is corrected (see below).**
- **download-matrix.json CORRECTED (2026-09-10, video-live re-probe with the real `additional.thumbnail.unit_id`)**: `unit_id=[<video thumb unit_id>]` → HTTP 200 `video/mp4` 52,887 B `VID_20260720_204209.mp4` (with AND without cache_key); the old misleading row (62,282 B image/jpeg) is reproduced as evidence of the D24 trap — it was `unit_id=[<video ITEM id>]`, a DIFFERENT file in the wrong id space. p_items now records `unitId` in the probe sample state.

### 4.6 `SYNO.Foto.Browse.Folder` (v2) / `Album` (v5) / `Person` (v3) — populated 2026-09-08

- `Folder list id=<parent>` (+ `offset=0`, `limit` — **`offset` is REQUIRED on this build: omitting it answers error 120 `errors.name=offset`, probed 2026-09-08**) → `data.list[]` (`{id, name: "/YYYY" full path, parent, owner_user_id, passphrase, shared, sort_by, sort_direction}`); root `id=0` → 11 year folders (`/2017` … `/2026` + `zz-probe-empty`); `/2023` → 12 month children. `Folder get id=` → `{folder: {…}}`; bad id → **642**; `Folder count id=` → `data = {count}` = files DIRECTLY in the folder (12 for `/2023` — months are folders).
- `Album list` (+`additional=["thumbnail"]`, `offset/limit`) → **populated 2026-09-09**: 「Mission Fixture」 id=9 (13 items), `additional.thumbnail.{cache_key,unit_id}` → coverId/coverCacheKey (fixture `album-list.json`). **No item-listing method on this build:** `Album list_item` → 103 (all versions), `Album.get` → metadata row only, `NormalAlbum/ConditionAlbum get` → `{list: []}`; `Browse.Item list(_with_filter)` accepts `album`/`album_id`/`id` but **silently ignores them** (whole-library rows/counts). ⇒ §13 **D31**: album dimension hidden, non-empty `albumIds` rejected by the gateway.
- `Person list` (+`additional=["thumbnail"]`) → `[]` — no faces in the synthetic library (user manual checklist).

### 4.7 `SYNO.Foto.Browse.Diff` (v7)

- `get_version` → `data = {"diff_version":0,"version_time":0}`.
- `get` (`diff_version=0`, `limit`, `version_time`) → `data = {diff_version, version_time, item: {modify, delete, merge, move}, album: {modify, delete}}` (fixture `diff-get.json`). P1-optional sync aid.

### 4.8 Parameter encoding (research #5/#6 — determined)

| Form | Result |
|---|---|
| bare scalar `sort_by=takentime` | ✅ accepted (91 ms) |
| JSON-quoted `sort_by="takentime"` | ✅ accepted (87 ms) — canonical |
| single-quoted `sort_by='takentime'` | ❌ **error 120** |
| JSON array `album_id=[1]`, `rating=[0]` | ✅ accepted |
| plain scalar `album_id=1` | ❌ **error 609** |

**Gateway rule: scalars plain (or JSON-quoted — both work), arrays/objects ALWAYS JSON literals. Never single-quote.**

### 4.9 Photos-specific error semantics (research #31 — determined on this build)

| Probe | Observed |
|---|---|
| bogus method (`Browse.Item definitely_not_a_method`) | **103** |
| bogus version (`Browse.Item` v99) | **104** |
| bogus API (`SYNO.Foto.DefinitelyNot`) | **102** |
| `Browse.Item get id=[999999999]` | **success, empty list** (no error!) |
| `Browse.Item get_exif id=999999999` | success (bad id is not an error — gateway maps empty/absent exif to 404; real shape §4.1) |
| `Browse.Folder get id=999999999` | **642** (folder not found) |
| `count_with_filter folder_filter=[999999999]` | **success + WHOLE-LIBRARY count (bogus id silently ignored)** — empty-index round 1 read `{count:0}` which was just the then-empty library |
| `Thumbnail get` bad id (HTTP) | **404, text/html body** |
| scalar `album_id` on list_with_filter | **609** |
| single-quoted string param | **120** |
| invalid/stale sid | **119** (Auth-level, all APIs) |

**Gateway rule: never reuse the Auth 4xx table for Foto APIs; map per-API codes exactly as above; empty-result ⇒ 404 at the mapper.**

### 4.10 Shared space — `SYNO.FotoTeam.*` mirror (isolated account)

Every real mirror API answers **error 801** for this account (no shared-space permission): `Browse.Item list`, `Browse.Timeline get`, `Search.Filter list`, `Search.Search count_item`, `Browse.Folder list` — all 801, fast, no transport surprise. `SYNO.FotoTeam.UserInfo` does not exist (**102** — the Team lib has no UserInfo). Fixture: `fototeam-probes.json`.

**Gateway rule (VAL-GW-011): map FotoTeam 801 → graceful HTTP 200 with well-formed EMPTY DTOs (buckets `[]`, `Page{items:[]}`, `{total:0}`, facets empty, folders `[]`). Never 500, never raw passthrough.**

### 4.11 FileStation (tools-only surface)

- `Info getinfo` → **103** (not privileged for this account — uploader uses Upload directly, re-confirmed).
- `List list_share` → `data = {offset, shares: [{name:"home", path:"/home", isdir:true}], total: 1}` — **rows live under `data.shares`, not `data.list`**; only `/home` visible (isolation confirmed).
- `CreateFolder create` (v2, `folder_path` + `name`) → ✅ works, path-confined to the test home. Created the PERSISTENT empty-folder UI fixture `zz-probe-empty` (now at `/home/Photos/zz-probe-empty` after the 2026-09-08 relocation — validators rely on it) + the `zz-probe-small` probe workspace (since removed, see §4.12).
- `Delete start` (v2, exact path) → ✅ removed the probe workspace + probe image after probing (cleanup-only writes).
- `Upload` (v2 pinned; v3 = error 414 on overwrite) — proven by the seeding run (20,066 files) and re-proven by the probe image upload.
- **`CopyMove start` → 400 ALWAYS for this account** (live-exhaustively probed 2026-09-08): every version (1/2/3), transport (GET query / form POST / JSON body), param shape (plain + quoted JSON array, scalar, `folder_path` variant), with/without `overwrite`, any destination (including same-root). `start` with NO params returns the same 400; `status` works (599 for a bogus taskid) — the API is alive, its `start` is gated/broken for non-admin sessions on this build. Do NOT use.
- **`Rename rename` (v2, `path` + `name` as JSON arrays) → ✅ works** with exactly the encodings CopyMove rejects. Used for the 2026-09-08 library relocation: the empty Photos-app folder was renamed aside (`/home/Photos` → `/home/zz-photos-app-empty`, app-created, still there, EMPTY) and the seeded root renamed into place (`/home/Photo` → `/home/Photos`) — zero deletions, library root now `/home/Photos` (D18).

### 4.12 The crafted probe image (re-created + re-probed 2026-09-08; **re-created + verdict 2026-09-10**; deleted after each pass)

The 200×150 EXIF-offset probe image (`ZZ_probe_tiny_20230601_020000.jpg`, EXIF `DateTimeOriginal=2023:06:01 02:00:00` + `OffsetTimeOriginal=+08:00`, mtime = the same instant) was re-created at `/home/Photos/zz-probe-small/` by the 2026-09-08 runs and exact-path-deleted after probing, and re-created once more on 2026-09-10 (final delivery) for the offset verdict (item id 280876, folder id 10385), then deleted again. Findings from its full lifecycle:
- **Index pickup ~20 s** after upload; **first-index `time` can be real-epoch ÷ 1000** (the §4.1bis transient — captured live twice on 2026-09-08) with `additional.exif` = empty strings until the metadata pass corrects both (latency variable — minutes to hours, §4.1bis).
- **EXIF-offset verdict (DETERMINED 2026-09-10, item 280876): DSM does NOT subtract `OffsetTimeOriginal`.** The corrected item read `time=1685584800` = `2023-06-01T02:00:00Z` — the `DateTimeOriginal` WALL time encoded as UTC. Offset subtraction would have produced `2023-05-31T18:00:00Z` (month 5). ⇒ `time` is always the local wall-clock-as-UTC encoding (D12) regardless of the offset tag; mappers must NOT attempt offset arithmetic (the gateway never does — `takenAt` passes `time` through).
- **Sub-240px thumbnails: 404 (text/html) for sm/m/xl in BOTH the generating state and the fully-ready state** (the item's `additional.thumbnail` reported `ready` for all three sizes while the GET still 404'd) — DSM does not upscale tiny originals.
- `zz-probe-empty` (the persistent empty-folder UI fixture) lives at `/home/Photos/zz-probe-empty` post-relocation — CreateFolder tolerates its existence; validators rely on it.

---

## 5. Official → DTO mapping (gateway/src/mapping implements THIS)

### Asset (PRD §8.3) ← `Browse.Item list/get` row

| DTO field | Official source | Notes |
|---|---|---|
| `id` | `id` | number |
| `type` | `type` | photo\|video\|live pass-through |
| `takenAt` | `time` | seconds; **local-time-encoded-as-UTC (D12, confirmed by the 23:41-in-May boundary item)** — UTC formatting only. Fresh uploads may carry the ÷1000 transient (§4.1bis) until DSM's metadata pass corrects them |
| `folderId` | `folder_id` | number |
| `cacheKey` | `additional.thumbnail.cache_key` | OPAQUE string — echo verbatim; immutable thumb key (never parse/reconstruct, §4.1) |
| `thumb.sm/m/xl` | `additional.thumbnail.sm/m/xl` | `"ready"` ⇒ `true`; `broken`/`generating`/absent ⇒ `false` (sub-240 originals: ready yet 404 — broken-image fallback) |
| `width`/`height` | `additional.resolution.width/height` | optional |
| `orientation` | `additional.orientation` | optional |
| `rating` | **NOT readable via `get`/`list`** (no top-level key on this build) | filter/facet-only — no rating display in P0 |
| `duration` | `additional.video_meta.duration` | **MILLISECONDS** — convert to seconds for the DTO |
| — dropped | `filename`, `filesize`, `indexed_time`, `owner_user_id`, `additional.*` rest | never cross the DTO boundary (VAL-GW-002 negative list) |

Gateway `additional` request set: `["thumbnail","resolution","orientation","video_meta"]` for pages (video_meta feeds the Asset `duration` badge; photos simply omit it) / `+["exif","video_convert","tag","description"]` where needed. Keyword pages come from `Search.Search list_item` rows — same mapping (verified populated: identical row shape). **`/api/original/:id` and the lightbox video download must map Asset.id → `additional.thumbnail.unit_id` before calling `Download`** (separate id space, §4.5). **D24 gateway implementation choice (2026-09-08, gateway-read-api): `unit_id` is retained SERVER-SIDE in a bounded recent-assets side cache keyed by item id (`{unitId, cacheKey, thumb readiness}` — everything the media proxy needs for cacheKey validation, readiness checks, and Download/Streaming addressing); the §8.3 Asset DTO gains NO field for it (VAL-GW-002's negative list).**

**Bucket mapper conventions (implemented, D23):** flatten `section[].list[]` → dedupe day-entries by (y,m,d) first-occurrence-wins → Σ `item_count` per (year, month) → sort descending. `get_with_filter` when any filter condition exists, plain `get` otherwise; `time` end normalized to end-of-day 23:59:59. **Keyword mode has no bucket shape — single pseudo-bucket `{year: 0, month: 0, count}` from `count_item` (sentinel 0/0 = pseudo; UI renders keyword results without month headers).**

**Asset DTO — D30 (2026-09-08, timeline-grid-core):** the §8.3 Asset gains `filename: string` (official row `filename`, display string only) because PRD §7.8 requires `<img alt>` = filename and VAL-UI-018/VAL-TL-019 cross-check against the DTO. Every other raw row field (`filesize`, `indexed_time`, `owner_user_id`, `additional`) stays stripped — VAL-GW-002's negative list holds except for this one deliberate, decision-recorded field.

**Filter mapper conventions (implemented):** `folderId` → `folder_filter=[id]` always (recursive; no non-recursive spelling exists on this build, so `includeSub` is accepted but does not change the encoding — document in the UI instead of faking it). `ratings` passes through incl. `0`=unrated (D25). `to` → `end_of_day(to)` (D23).

### Bucket ← `Browse.Timeline get(_with_filter)` → `data.section[].list[]`

| DTO field | Official source |
|---|---|
| `year` / `month` | day-entry `year` / `month` |
| `count` | Σ `item_count` over the month's day-entries — **after flattening `section[].list[]` and deduping by (year, month, day)** (mid-index duplicate transient, §4.2) |

Filtering: `get_with_filter time=[{start_time, end_time}]` with **`end_time` = last second of the wanted end day** (day-inclusive rule — §4.2 proven: end=May-31T23:59:59 → exact May 346; end=Jun-1 00:00 → 357 with June-1 bleed). Fallback chain from PRD #6 unnecessary (`list_basic_timeline_info_with_filter` works but 1.7 MB unfiltered; `RecentlyAdded` is not a bucket source).

### Facets ← `Search.Filter list` (v4)

| DTO field | Official facet key | Mapping |
|---|---|---|
| `person[] {id,name,count,coverId?}` | `person` | `{id, name, item_count→count, cover→coverId}` (0 entries on this account — no faces) |
| `camera[] {id,name}` | `camera` | as-is — DETERMINED: bare-array `{id,name}` entries (5 cameras, e.g. ILCE-7M4=182) |
| `lens[] {id,name}` | `lens` | as-is — DETERMINED: 4 lens entries |
| `tag[] {id,name}` | `general_tag` | as-is — 0 entries on this build (no auto year-tags); honest-empty, UI hides the dimension |
| ~~`album[]`~~ — **D31: key OMITTED** (album dimension hidden) | (was `Browse.Album list`) | cover shape captured (fixture `album-list.json`) but this build has NO album filter data path — re-enable per §13 D31 |
| `hasRating` | `'rating' in facets` | true on this build (value `[0]` = unrated present) |

### Filter → official params (encoding §4.8)

| DTO field | Official param |
|---|---|
| `from`/`to` | `time=[{start_time,end_time}]` — **`end_time` = last second of the wanted end day (day-inclusive rule, §4.2); honored on count_with_filter + list_with_filter + Timeline get_with_filter + list_basic_timeline_info_with_filter** |
| `folderId` (+`includeSub`) | `folder_filter=[id]` — **RECURSIVE (confirmed)**; plain `folder_id` spelling is IGNORED on count_with_filter |
| `albumIds` | **rejected 400 (D31)** — this build silently ignores `album_id`; the param is never emitted |
| `personIds` / `cameraIds` / `lensIds` / `tagIds` | `person=[…]` / `camera=[…]` / `lens=[…]` / `general_tag=[…]` — facet ids DETERMINED (§4.3: camera 179–183, lens 78/89/90/91); `person`/`general_tag` have no ids on this account (0 entries) |
| `ratings` | `rating=[…]` — **`0` = unrated (confirmed: [0]=ALL on an unrated library, facet value `[0]`)** |
| `itemType` | `item_type=[0|1]` (facet id: 0=photo, 1=video) |
| `q` (non-empty) | routes to `Search.Search list_item/count_item` exclusively (D3); other conditions ignored; matches filenames only (§4.4) |

### Page / count

`Page{offset, items}` — offset echoed from the request; `count` → `{total}` from `count_with_filter data.count`.

---

## 6. PRD §13 decisions (PROMOTED 2026-09-08 — gateway-read-api carried D23–D28 into PRD.md §13 verbatim)

| # | Proposed decision | Reason |
|---|---|---|
| D17 | Timeline 响应键为 `data.section`；mappers 以 API_MAP 为准，不沿用早期就绪检查的 `data.list` 记录 | 实测（本机此版本） |
| D18 | 非法参数/资源不存在的 Photos 层错误码按 API_MAP §4.9 逐 API 映射；空结果一律映射 404（`get` 对不存在 id 返回 success+空列表） | 实测：Photos 4xx ≠ Auth 4xx |
| D19 | 网关对 FotoTeam 801 一律映射为 200 + 空 DTO（隔离账号的优雅降级） | 实测：共享空间无权限 = 801 |
| D20 | 缩略图代理对 NAS 非 2xx/非图片响应一律按 404 处理（NAS 的 Thumbnail 404 是 text/html，不是 JSON envelope） | 实测 |
| D21 | 会话并发：同账号第二个登录不中断首个会话（无 107）；网关仍按「每会话一个 sid」实现，119 唯一映射 401 | 实测 |
| D22 | 过滤参数一律 JSON 数组（标量 `album_id` 被拒绝 609）；禁用单引号字符串（120） | 实测 |
| D23 | **桶数据：`Timeline get(_with_filter)` 读 `data.section[].list[]`（日条目 {year,month,day,item_count}），聚合前先按 (y,m,d) 去重**（索引中途 DSM 分页重快照会产生重复日条目，总和膨胀——2026-09-08 实测 213,768 vs 20,066；终态无重复，去重恒等）。`time` 过滤的 end 边界按天包含：end_time 发「wanted end day 的 23:59:59」 | 实测（含边界判定：end=Jun-1 00:00 → 357，end=May-31 23:59:59 → 346 精确） |
| D24 | **`Download.unit_id` / `Streaming.id` 使用 `additional.thumbnail.unit_id`（与 item.id 不同的 id 空间）**；cache_key 可省略；伪 id → HTTP 200 + JSON 117（嗅探 envelope，勿信状态码） | 实测：unit_id=[260729] 返回 item 自身文件；item id 空间返回错误 117 |
| D25 | **`rating=[0]` = 未评分**（全部未评分库上 [0]=全部 20,066、[1..5]=0；facet 值 `[0]`）；`get`/`list` 行无 rating 字段 → 评分仅用于过滤/计数，P0 无星级展示 | 实测 |
| D26 | **深分页 offset=20000 p50 = 1572 ms > 1 s ⇒ §5.3 按月降级模式启用**（注意：本机 NAS 基线 offset=0 也 ~1.5 s，深分页仅 +100 ms；门限按 PRD #10 绝对值执行）。limit 无截断（≤5000 实测），网关仍用 limit=200 | 实测（PRD #10） |
| D27 | **缩略图陈旧保护在网关侧**：NAS 对错误/陈旧 cache_key 照样 200 返回当前缩略图（不校验），且响应无 Cache-Control——网关必须自行校验 cacheKey 并自设 immutable 头；子 240px 原图三种尺寸均 404（即使 DTO ready）→ 按损坏图占位 | 实测 |
| D28 | **新导入可见性**：File Station 新上传 ~20 s 入索引，但首索引 `time` = epoch÷1000（1970 排尾）且 exif 为空串，元数据扫描数小时后修正——前端按原样展示（不伪造数据），60 s 桶刷新会看到修正后移动 | 实测（tiny 探针图两次捕获该瞬态） |

*(Final-delivery status (2026-09-10): **no honest-pending rows remain.** Facet VALUES DETERMINED — real entry shapes + AND/OR intersection matrix with real facet ids recorded (§3 row 3, §4.3, `filter-matrix-counts.json`); EXIF-offset verdict DETERMINED — OffsetTimeOriginal ignored (§4.12). The Streaming official-player quality-ladder trace remains out of mission scope by decision (§4.5 M3 note) — the shipped fallback mechanic covers playback. **Album/rating rows are DETERMINED — see §13 D31.**)*

---

## 7. Fixture index (`gateway/test/fixtures/` — unit-test inputs, sanitized)

| File | Answers |
|---|---|
| `api-info.json` | §1 version map ✅ |
| `search-filter-list.json` | **DETERMINED (2026-09-10 refresh):** 15 facet keys; `camera` 5 + `lens` 4 bare-array `{id,name}` entries; `time` 116 month buckets with UTC bounds; `rating` `[0,1,3,5,2,4]`; `general_tag`/`person` empty (no tags/no faces on this account) |
| `item-list-bare.json` / `item-list-page.json` / `item-list-video-full-additional.json` | **populated** Item row shapes (bare keys, gateway page, video_meta/video_convert full) |
| `item-get.json` / `item-get-exif.json` | **populated** get (exif block, no rating key) / get_exif (`{list:[{exif:[{key,value}]}]}`) ✅ |
| `timeline-get.json` / `timeline-get-with-filter.json` | **populated `data.section` chunks → day-entries** (366 KB; the mapper's ground truth). NOTE (2026-09-10 audit): `timeline-get-with-filter.json` is currently byte-identical to `timeline-get.json` (the filtered run's fixture-write captured the unfiltered payload); the FILTERED-call evidence lives in the probe summaries (2023-05 → months=[2023-05], sum 346) + `filter-time-window-counts.json` — treat the -with-filter fixture as an unfiltered duplicate, not a filtered sample |
| `item-list-basic-timeline-info.json` / `-with-filter.json` / `recently-added-get-timeline.json` | per-file fallback rows (20,066) / recency-blob verdict |
| `search-count-item.json` / `search-list-item-keyword.json` / `search-list-item-grouped-month.json` / `search-suggest.json` | **populated keyword surface** (count=40, plain-item rows) |
| `item-list-limit-caps.json` / `item-list-deep-offset-timings.json` | **populated PRD #10**: no truncation ≤5000; deep p50 1572 ms (§13 D26) |
| `filter-time-window-counts.json` / `item-list-with-filter-time.json` | **time-filter honor + day-inclusive boundary evidence** |
| `filter-matrix-counts.json` | **WRITTEN 2026-09-10 (final-delivery refresh, real facet ids):** single-dim counts (camera=4057, lens=4011, time 2023-05=347), AND/OR matrix (time+camera=71 ⊆ both → intersection CONFIRMED; camera+lens=0 empty-intersection control), rating semantics ([0]=20063 unrated remainder, [1..5]=5) |
| `folder-list.json` / `folder-list-children.json` / `folder-get.json` / `folder-count.json` | **populated** Folder shapes (11 years, 12 months, get/count) |
| `album-list.json` / `person-list.json` | **populated album cover shape** (Mission Fixture id=9, 13 items, 2026-09-09) / person empty (no faces) |
| `thumbnail-get-matrix.json` / `thumbnail-tiny-240.json` | **populated** ready/stale/bad matrix (no Cache-Control, stale served) / sub-240 404s |
| `download-matrix.json` / `streaming-quality-matrix.json` | unit-id evidence / streaming enum + 404 semantics |
| `diff-get-version.json` / `diff-get.json` | Diff shapes ✅ (diff_version 43734, version_time ms) |
| `error-codes.json` / `error-119-stale-sid.json` | error semantics ✅ (incl. count_with_filter bogus-folder whole-library) |
| `fototeam-probes.json` | shared-space 801 semantics ✅ |
| `filestation-info-getinfo.json` / `filestation-list-share.json` | FileStation surface (list_share `[]` this run — round 1 saw `[home]`; do not rely on list_share) |
| `item-probe-tiny.json` / `timezone-boundary-item.json` / `timezone-offset-item.json` | crafted-image lifecycle / **D12 boundary item (23:41-in-May)** / ÷1000 transient capture |

---

## 8. §9 row → section checklist (VAL-CROSS-017 evidence)

| §9 row | API_MAP section |
|---|---|
| 1 | §2 (login & session lifecycle) |
| 2 | §3 row 2 + §4.3 (facet keys, rating=[0]=unrated) |
| 3 | §3 row 3 + §4.2 (time honored, day-inclusive) + §5 Filter |
| 4 | §3 row 4 + §4.8 + §13 D31 (album_id spellings accepted but silently ignored; dimension hidden) |
| 5 | §3 row 5 (count_with_filter `{count}`, bogus-folder ignored) |
| 6 | §3 row 6 + §4.2 (chunks → day-entries, dedupe, day-inclusive end) + §5 Bucket |
| 7 | §3 row 7 + §4.4 (keyword = filenames, count=40, no bucket shape) |
| 8 | §3 row 8 + §4.6 (folder_filter recursive ✓) |
| 9 | §3 row 9 + §4.5 (ready/stale/404 matrix, no Cache-Control, sub-240) + D27 |
| 10 | §3 row 10 + D26 (deep-offset p50 1572 ms → §5.3 on; caps ≤5000) |
| 11 | §3 row 11 + §4.6/§5 Facets (album cover shape populated 2026-09-09; dimension hidden per D31) |
| 12 | §3 row 12 (whitelist discipline) + §4.9 |

## 9. Re-running

```bash
pnpm --filter synphoneo-tools build
pnpm --filter synphoneo-tools probe                    # full kit (~10–15 min incl. tiny-image index poll)
pnpm --filter synphoneo-tools probe -- --only apiInfo,facets,filterMatrix,limits,timeline,keyword,thumbnail,download,streaming,timezone,followup,d12boundary
```

Serial calls only (NAS discipline ≤2 list-class); the runner logs in via the saved device token, scrubs sid/did/password/TOTP from every written byte, logs out, and writes `gateway/test/fixtures/*.json` + `.fixtures/probe-runs/<ts>/`. `followup` closes the unit-id/get_exif/time-matrix/sub-240 gaps and re-creates the tiny probe image (cleanup runs at the end of every full run); `d12boundary` re-verifies the day-inclusive rule + D12 boundary item. **All AWAITING-* rows were resolved 2026-09-10 (final delivery) — if a future re-run prints "entries: 0", check the bare-array vs `{list}` envelope parsing first (§4.3) before concluding the facet values are empty.** Mappers in `gateway/src/mapping` follow API_MAP, never assumptions.

### Thumbnail identity correction (2026-09-26)

The earlier thumbnail probe established HTTP success but did not compare image identity. A fresh comparison against Download of the same unit proved `Thumbnail get type=unit` must use `additional.thumbnail.unit_id`. For item 260945 / unit 260729, the item-id request returned a different image (mean RGB error 71.96 against the resized original); the unit-id request matched (8.80 after thumbnail recompression). Both answered 200. Missing IDs in the unit namespace can instead produce 404. Gateway URLs remain item-based; the authenticated side-cache resolves the upstream unit ID.
