# API_MAP.md — Synology Photos API ground truth for SynPhoNeo

**Probe kit:** `tools/src/probes/` (PRD §9 #1–12 + research/synology-foto-api.md §16, 31 probes).
**First full run:** 2026-09-07T13:23Z against the REAL NAS, test account `synphoneo_test`, serial calls, read-only (the only writes: the two mission-sanctioned FileStation operations — CreateFolder empty-folder fixture `zz-probe-empty`, plus one probe image, exact-path-deleted after probing). 56 recorded calls, p50-class timings per call in the session log `.fixtures/probe-runs/2026-09-07T13-23-02-390Z/`.

> ⚠️ **Populated-library status (ROOT-CAUSED + FIXED 2026-09-08):** the 20,063 seeded files were on disk all along, but the seed had gone to **`/home/Photo`** while this DSM's Photos app indexes the test account's **`/home/Photos`** — every empty Photos API response was CORRECT (DSM healthy; the earlier "stalled indexer" diagnosis was wrong). The whole tree (10 year folders + `zz-probe-empty`) was relocated to `/home/Photos` on 2026-09-08 via a FileStation.Rename root swap (D18, PRD §13; CopyMove is 400-broken for this account — see §4.11); per-year File Station counts re-verified exact at the new root. Rows marked **PENDING-INDEX** below are honest "not determined + decision" entries per PRD §0; the kit re-runs them as-is once indexing works:
> ```bash
> pnpm --filter synphoneo-tools build && pnpm --filter synphoneo-tools probe
> ```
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
| 1 | `Auth login` + `enable_device_token`; 2nd login with `did` skips OTP | ✅ Device-token login works; concurrent sessions coexist; logout kills the sid (119) | login p50 3337–5223 ms | none — recipe as planned |
| 2 | `Search.Filter list` facets; rating?; 「未评分」 | 15 facet keys present (§4.3); `rating` facet **exists** (value `[]` — no rated items yet); unrated semantics **PENDING-INDEX** (`rating=[0]` vs counts, re-run populated) | 8974 ms (facet call on empty index — slow call confirmed) | if `[0]`≠unrated when populated → hide 「未评分」 chip (PRD §5.5 note) |
| 3 | `list_with_filter` `time+person+camera+lens` intersection | **PENDING-INDEX** (param spellings + count_with_filter plumbing verified; no items to intersect). Method accepts JSON-array filter params; scalar `album_id` rejected 609 ⇒ arrays are canonical | ~90–180 ms/call empty | if intersection fails when populated → PRD #3 fallback (「停，重新评估 P0」) |
| 4 | `list_with_filter` + `album_id` | **Spelling determined:** `album_id=[<id>]` (JSON array) accepted; `album_id=<scalar>` → **error 609**; `id=<scalar>`/`id=[<id>]` accepted (weak evidence on empty library — re-confirm with the real album). Stacking `album_id`+`time`: PENDING-INDEX (needs the 「Mission Fixture」 album) | ~90 ms | gateway always sends JSON arrays (encoding §8) |
| 5 | `count_with_filter` same params | ✅ Works; `data = {count: N}`; accepts the same filter keys (empty-index count 179 ms; whole-library count 0) | ~90–180 ms | 「约 N 项」 viable as planned |
| 6 | `Browse.Timeline get` vs `list_basic_timeline_info_with_filter` buckets | **Method shape determined; populated buckets PENDING-INDEX.** `Timeline get` response key is **`data.section`** (NOT `data.list` — the readiness-era guess was wrong; fixture `timeline-get.json`); `list_basic_timeline_info`(+`_with_filter`) exist on Item v7 and answer success; `RecentlyAdded get_timeline` also answers. All return empty rows on the empty index | each ~90–600 ms | fallback plan per PRD #6 stands: if neither returns year/month counts when populated → facet `time` + per-month `count_with_filter` (slow, risk noted). **Gateway mappers must read `data.section`.** |
| 7 | `Search.Search list_item` + facet param | **Path verified:** `list_item`/`count_item`/`suggest` all answer (data key `list`). Keyword+facet acceptance: PENDING-INDEX (no keyword matches exist yet; facet ids unknown on empty index) | ~90–200 ms | D3 keyword-exclusive default unchanged |
| 8 | `folder_filter` recursion | **PENDING-INDEX** (needs folder ids + counts). Plumbing verified: `folder_filter:[999999]` → `count_with_filter` → `{count:0}` success; `Browse.Folder get` bad id → **642** | ~90 ms | if non-recursive when populated → no 「含下级」 switch (PRD §5.4) |
| 9 | `Thumbnail get` `_sid`+`cache_key`; broken xl; headers | **Partially determined:** `_sid`-in-URL works (the kit's binary path uses it); bad id → **HTTP 404 with a text/html body (NOT JSON)** — the gateway must treat non-2xx/non-image as 404 without parsing the body. Ready-thumb headers + stale-cache_key + not-ready statuses: PENDING-INDEX | bad-id 404 fast (~90 ms) | gateway thumb proxy: readiness from DTO first (§6.6), never trust a NAS error body |
| 10 | `limit` cap; `offset=20000` p50 | **PENDING-INDEX** (0 items → 0 returned; empty-index offset=20000 p50 95 ms is meaningless). Plumbing + harness verified (5-sample p50 + baseline) | — | §5.3 per-month degradation decision deferred to the populated re-run (PRD #10: >1 s ⇒ enable) |
| 11 | 人物 / 相册封面缩略图 | Album cover: `Album list additional=["thumbnail"]` accepted (shape PENDING-INDEX — no albums yet). Person cover: facet `person` empty (no faces — expected); facet `cover`-id → Thumbnail get path identified but unexercised | — | if covers unusable when populated → 首字缩写占位 (PRD #11 fallback) |
| 12 | 写方法在白名单外 → 网关 403 | ✅ **Kit-side determination:** the write surface (`Browse.Item set/add_tag/copy/delete/move/rename/remove_tag`, `Album set_*`, …) was enumerated and **never called** (read-only discipline). The gateway's 403-at-whitelist is asserted by gateway-core tests (VAL-GW-007/008) | — | gateway: whitelist-only proxy; NAS-side behavior of writes is intentionally unknown |

**Additional research-§16 probes answered this run (beyond §9's 12):** encoding leniency (§4.8), Photos-specific 4xx semantics (§4.9), Diff shapes (§4.10), FotoTeam mirror (§4.11), FileStation surface (§4.12), session lifecycle (§2). PENDING-INDEX list: populated Timeline/bucket shape, facet ids/values, rating semantics, AND/OR matrix, keyword matching, limit caps, deep-offset p50, thumbnail ready/stale/generating matrix, Download originals, Streaming quality matrix, video_meta/video_convert, get_exif shape, covers, sub-240px originals, EXIF-offset + 23:30 month-bucket (the crafted probe image must be RE-CREATED by the re-run — see §4.12; the kit re-probes it automatically).

---

## 4. Official API reference (probed)

### 4.1 `SYNO.Foto.Browse.Item` (v7)

- `list` / `list_with_filter`: `offset`, `limit`, optional `folder_id`, `album_id`/`id` (JSON array), `type` (photo|video|live), `sort_by`, `sort_direction`, `additional` (JSON array), filter keys per §4.3. Response `data.list[]` (base fields + `additional` blocks; `time` seconds, `indexed_time` milliseconds; `type` ∈ photo|video|live).
- **Bad item id → `get` answers SUCCESS with an EMPTY list** (not a Photos-404). Gateways map empty-result → 404 themselves.
- `get_exif`: method exists on v7; answers success even for a bad id (scalar `id` spelling) — response shape **PENDING-INDEX** (top unknown; fallback `list additional=["exif"]` verified present as a block).
- `list_basic_timeline_info` / `list_basic_timeline_info_with_filter`: exist on v7, answer success; row shape PENDING-INDEX.
- Write methods exist (`set`, `add_tag`, `copy`, `delete`, `move`, `remove_tag`, `rename`) — **FORBIDDEN** for SynPhoNeo (whitelist 403).

### 4.2 `SYNO.Foto.Browse.Timeline` (v6) — bucket API

- `get` / `get_with_filter` (params = the §4.3 filter keys). Response key on this build: **`data.section[]`** — each row year/month/count (PENDING-INDEX for the populated row shape). Fixtures: `timeline-get.json`, `timeline-get-with-filter.json`.
- `Browse.RecentlyAdded get_timeline` (v6) also answers (candidate #3). `Browse.Item list_basic_timeline_info_with_filter` (v7) candidate #2.

### 4.3 `SYNO.Foto.Search.Filter` (v4) — facets

`list` → the 15 facet keys on this build: `aperture, camera, exposure_time_group, favorite, flash, focal_length_group, folder_filter, general_tag, geocoding, iso, item_type, lens, person, rating, time`. On the empty index every value is `[]` (fixture `search-filter-list.json`). Expected entry shapes when populated (Z-REPO-consistent): `camera/lens: [{id, name}]` · `person: [{cover, id, item_count, name, show}]` · `item_type: [{id, name}]` · `time: [{year, month, start_time, end_time}]` (UTC-midnight boundaries — D12) · `rating: []`-present-here.

Filter keys for `list_with_filter` / `count_with_filter` / `Timeline get_with_filter` = the same names; values JSON-encoded arrays (`time=[{start_time,end_time}]`, `rating=[1,2]`, `camera=[14]`, `folder_filter=[…]`).

### 4.4 `SYNO.Foto.Search.Search` (v7) — keyword (exclusive per D3)

- `list_item`: `keyword` (bare or JSON-quoted both accepted), `offset`, `limit`, `timeline_group_unit` (day|month|year — accepted; grouped row shape PENDING-INDEX), `additional`. Response `data.list[]`.
- `count_item`: `keyword` → `data = {count}`.
- `suggest`: `keyword` → `data = {list: []}`.
- Keyword surface (what it matches — filename vs EXIF vs tags): **PENDING-INDEX** (0 items to match; the seeded `synphoneo_*` names make this a 2-call re-run).

### 4.5 `SYNO.Foto.Thumbnail` (v2) / `SYNO.Foto.Download` (v2) / `SYNO.Foto.Streaming` (v2)

- `Thumbnail get`: params `id`, `cache_key` (`{id}_{unix-sec}`), `type="unit"`, `size` ∈ sm|m|xl (240/320/1280 short side per Z-REPO measurement), `_sid` in URL — **verified pattern** (kit binary path). Bad id → **HTTP 404, body text/html** (not the JSON envelope). Ready/stale/generating matrix + response `Cache-Control`: PENDING-INDEX.
- `Download download`: `unit_id=[<id>]` (JSON array), `cache_key` optional-ness PENDING-INDEX; returns original bytes.
- `Streaming streaming`: `id`, `quality` ∈ low|medium|high|original|mobile. Quality matrix + official-web-player trace (HLS vs progressive): **PENDING-INDEX** — requires a video item in the index. The kit sniffs MP4/Matroska/HLS-playlist/JSON per quality automatically on re-run.

### 4.6 `SYNO.Foto.Browse.Folder` (v2) / `Album` (v5) / `Person` (v3)

- `Folder list id=<parent>` → `data.list[]` (`{id, name: "/YYYY" full path, parent, …}`); `Folder get id=` → row; bad id → **642**; `Folder count id=` → `data = {count}` (files directly in the folder).
- `Album list` (+`additional=["thumbnail"]`, `offset/limit`) → `data.list[]`; manual fixture 「Mission Fixture」 not yet created → `[]` (PENDING-INDEX for cover shape).
- `Person list` (+`additional=["thumbnail"]`) → `data.list[]` — empty (no faces; user manual checklist).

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
| `Browse.Item get_exif id=999999999` | success (shape PENDING-INDEX) |
| `Browse.Folder get id=999999999` | **642** (folder not found) |
| `count_with_filter folder_filter=[999999999]` | success, `{count:0}` |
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

### 4.12 The crafted probe image (NOT on the NAS — re-create at the probe-kit re-run)

The 200×150 EXIF-offset probe image (`ZZ_probe_tiny_20230601_020000.jpg`, EXIF `DateTimeOriginal=2023:06:01 02:00:00` + `OffsetTimeOriginal=+08:00`) was uploaded to `/home/Photo/zz-probe-small/` on 2026-09-07 and **exact-path-deleted by that run's cleanup** (`zz-probe-small` + image gone — File-Station-verified 2026-09-08 by a full walk of all 120 month folders + top level; a `*probe*` recursive search also returns nothing). The PENDING-INDEX probes that need it (sub-240px originals, generating-thumb status, EXIF-offset month-bucket rule) require the probe-kit re-run to RE-CREATE it — `p_filestation.ts` now targets `/home/Photos/zz-probe-small` (D18 root). Once indexed it answers three open probes at once: sub-240px thumbnail behavior, generating-thumb HTTP status, and whether DSM subtracts EXIF offsets (`time` ≈ 2023-05-31 18:00Z ⇒ honored/May bucket vs 2023-06-01 02:00Z ⇒ ignored/June bucket) — plus the 23:30-local month-bucket rule via the boundary-item check in `p_timezone`.

---

## 5. Official → DTO mapping (gateway/src/mapping implements THIS)

### Asset (PRD §8.3) ← `Browse.Item list/get` row

| DTO field | Official source | Notes |
|---|---|---|
| `id` | `id` | number |
| `type` | `type` | photo\|video\|live pass-through |
| `takenAt` | `time` | seconds; **local-time-encoded-as-UTC (D12)** — UTC formatting only |
| `folderId` | `folder_id` | number |
| `cacheKey` | `additional.thumbnail.cache_key` | `{id}_{ts}` — immutable thumb key |
| `thumb.sm/m/xl` | `additional.thumbnail.sm/m/xl` | `"ready"` ⇒ `true`; `broken`/`generating`/absent ⇒ `false` |
| `width`/`height` | `additional.resolution.width/height` | optional |
| `orientation` | `additional.orientation` | optional |
| `rating` | PENDING-INDEX (`get additional` readability unknown — probe #8 of research) | optional field |
| `duration` | `additional.video_meta` (shape PENDING-INDEX) | P1/video |
| — dropped | `filename`, `filesize`, `indexed_time`, `owner_user_id`, `additional.*` rest | never cross the DTO boundary (VAL-GW-002 negative list) |

Gateway `additional` request set: `["thumbnail","resolution","orientation"]` (pages) / `+["exif","video_convert","video_meta","tag","description"]` where needed. Keyword pages come from `Search.Search list_item` rows — same mapping (fixture re-verified when populated).

### Bucket ← `Browse.Timeline get` → `data.section[]`

| DTO field | Official source |
|---|---|
| `year` / `month` / `count` | row fields (populated row shape PENDING-INDEX — mappers re-checked against `timeline-get.json` after the re-run) |

Fallback chain (PRD #6): `Timeline get_with_filter` → `Browse.Item list_basic_timeline_info_with_filter` → facet `time` + per-month `count_with_filter` (slow; risk note).

### Facets ← `Search.Filter list` (v4)

| DTO field | Official facet key | Mapping |
|---|---|---|
| `person[] {id,name,count,coverId?}` | `person` | `{id, name, item_count→count, cover→coverId}` |
| `camera[] {id,name}` | `camera` | as-is |
| `lens[] {id,name}` | `lens` | as-is |
| `tag[] {id,name}` | `general_tag` | as-is |
| `album[] {id,name,coverId?,coverCacheKey?,count?}` | `Browse.Album list` | cover fields from `additional.thumbnail` (shape PENDING-INDEX) |
| `hasRating` | `'rating' in facets` | true on this build (key exists) |

### Filter → official params (encoding §4.8)

| DTO field | Official param |
|---|---|
| `from`/`to` | `time=[{start_time,end_time}]` |
| `folderId` (+`includeSub` if recursion confirmed) | `folder_filter=[id]` (recursion PENDING-INDEX; plain `folder_id` spelling also accepted on list) |
| `albumIds` | `album_id=[…,…]` (JSON array — scalar ⇒ 609) |
| `personIds` / `cameraIds` / `lensIds` / `tagIds` | `person=[…]` / `camera=[…]` / `lens=[…]` / `general_tag=[…]` |
| `ratings` | `rating=[…]` (incl. `0` = unrated, semantics PENDING-INDEX) |
| `itemType` | `item_type=[0|1]` (facet id: 0=photo, 1=video) |
| `q` (non-empty) | routes to `Search.Search list_item/count_item` exclusively (D3); other conditions ignored |

### Page / count

`Page{offset, items}` — offset echoed from the request; `count` → `{total}` from `count_with_filter data.count`.

---

## 6. Proposed PRD §13 additions (where PRD expectations don't hold)

| # | Proposed decision | Reason |
|---|---|---|
| D17 | Timeline 响应键为 `data.section`；mappers 以 API_MAP 为准，不沿用早期就绪检查的 `data.list` 记录 | 实测（本机此版本） |
| D18 | 非法参数/资源不存在的 Photos 层错误码按 API_MAP §4.9 逐 API 映射；空结果一律映射 404（`get` 对不存在 id 返回 success+空列表） | 实测：Photos 4xx ≠ Auth 4xx |
| D19 | 网关对 FotoTeam 801 一律映射为 200 + 空 DTO（隔离账号的优雅降级） | 实测：共享空间无权限 = 801 |
| D20 | 缩略图代理对 NAS 非 2xx/非图片响应一律按 404 处理（NAS 的 Thumbnail 404 是 text/html，不是 JSON envelope） | 实测 |
| D21 | 会话并发：同账号第二个登录不中断首个会话（无 107）；网关仍按「每会话一个 sid」实现，119 唯一映射 401 | 实测 |
| D22 | 过滤参数一律 JSON 数组（标量 `album_id` 被拒绝 609）；禁用单引号字符串（120） | 实测 |

*(PENDING-INDEX rows — deep-offset >1 s ⇒ §5.3 per-month degradation, rating=[0] semantics, folder_filter recursion, keyword surface, limit caps — get their §13 entries from the populated re-run of this kit.)*

---

## 7. Fixture index (`gateway/test/fixtures/` — unit-test inputs, sanitized)

| File | Answers |
|---|---|
| `api-info.json` | §1 version map |
| `search-filter-list.json` | facet keys incl. `rating` (empty-index values) |
| `item-list-bare.json` / `item-list-page.json` / `item-list-video-full-additional.json` | Item row shape (empty-index baselines; overwritten with populated pages on re-run) |
| `item-get.json` / `item-get-exif.json` | get / get_exif shapes (PENDING-INDEX content) |
| `timeline-get.json` / `timeline-get-with-filter.json` | **`data.section` key** + empty baseline |
| `item-list-basic-timeline-info.json` / `-with-filter.json` / `recently-added-get-timeline.json` | bucket fallback candidates |
| `search-count-item.json` / `search-list-item-keyword.json` / `search-list-item-grouped-month.json` / `search-suggest.json` | keyword surface |
| `item-list-limit-caps.json` / `item-list-deep-offset-timings.json` | PRD #10 harness (values PENDING-INDEX) |
| `filter-matrix-counts.json` | AND/OR matrix (values PENDING-INDEX) |
| `folder-list.json` / `folder-list-children.json` / `folder-get.json` / `folder-count.json` | Folder shapes |
| `album-list.json` / `person-list.json` | Album/Person shapes (manual fixture pending) |
| `thumbnail-get-matrix.json` / `thumbnail-tiny-240.json` | Thumbnail matrix (PENDING-INDEX rows) |
| `download-matrix.json` / `streaming-quality-matrix.json` | media probes (PENDING-INDEX) |
| `diff-get-version.json` / `diff-get.json` | Diff shapes ✅ |
| `error-codes.json` / `error-119-stale-sid.json` | error semantics ✅ |
| `fototeam-probes.json` | shared-space 801 semantics ✅ |
| `filestation-info-getinfo.json` / `filestation-list-share.json` | FileStation surface ✅ |
| `item-probe-tiny.json` / `timezone-boundary-item.json` / `timezone-offset-item.json` | crafted-image + D12 probes (PENDING-INDEX) |

---

## 8. §9 row → section checklist (VAL-CROSS-017 evidence)

| §9 row | API_MAP section |
|---|---|
| 1 | §2 (login & session lifecycle) |
| 2 | §3 row 2 + §4.3 (facet keys/rating) |
| 3 | §3 row 3 + §4.3/§5 Filter |
| 4 | §3 row 4 + §4.8 (album spellings, 609) |
| 5 | §3 row 5 (count_with_filter `{count}`) |
| 6 | §3 row 6 + §4.2 (`data.section`) |
| 7 | §3 row 7 + §4.4 |
| 8 | §3 row 8 (recursion pending) + §4.6 |
| 9 | §3 row 9 + §4.5 (404 text/html) |
| 10 | §3 row 10 (PENDING-INDEX; harness §7) |
| 11 | §3 row 11 + §4.6/§5 Facets |
| 12 | §3 row 12 (whitelist discipline) + §4.9 |

## 9. Re-running

```bash
pnpm --filter synphoneo-tools build
pnpm --filter synphoneo-tools probe                    # full kit (~7 min incl. index poll)
pnpm --filter synphoneo-tools probe -- --only apiInfo,facets,filterMatrix,limits,timeline,keyword,thumbnail,download,streaming,timezone
```

Serial calls only (NAS discipline ≤2 list-class); the runner logs in via the saved device token, scrubs sid/did/password/TOTP from every written byte, logs out, and writes `gateway/test/fixtures/*.json` + `.fixtures/probe-runs/<ts>/`. Update this file's PENDING-INDEX rows from the new summary — mappers in `gateway/src/mapping` follow API_MAP, never assumptions.
