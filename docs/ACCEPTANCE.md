# SynPhoNeo — 验收报告 / Acceptance Report (PRD §11, §14)

Final acceptance roll-up for the SynPhoNeo mission (read-only fast
photo-browsing frontend for Synology Photos). Generated 2026-09-10
(final-delivery, droid-free semantic resume).

Companion artifacts: [`docs/PERF.md`](PERF.md) (budget procedures + recorded
runs), [`API_MAP.md`](../API_MAP.md) (official-API ground truth),
[`README.md`](../README.md) (run/deploy docs).

---

## a) §1.1 测试条件（Test conditions）

| Condition | Recorded value | Source |
|---|---|---|
| Library | **20,066 items** seeded (20,003 photo + 63 video; per D29 the 3 synthetic live pairs never merge on this build — every seeded file is one item). During final sessions the live NAS total read 20,067–20,068 because of probe-image uploads (each exact-path-deleted after its probe) | seeding verification; probe summaries |
| Thumbnail readiness | `sm` thumbs confirmed ready across sampled offsets 0/6000/12000/19900 before every measurement session (probe + gateway-served 200s) | `thumbnail-status` probe, `docs/PERF.md` standard |
| Network | LAN, wired gigabit (NAS at `192.168.1.23:5000` over the local network) | environment |
| Browser / viewport | Headless Chrome for Testing (Playwright chromium build) via raw CDP, `--headless=new`; 1920×1080, deviceScaleFactor 1, default density (160px cells verified in-DOM); cold browser cache per timed run (`Network.clearBrowserCache` + `setCacheDisabled`) | `docs/PERF.md` |
| Gateway state | Warm — `/health` OK, session established via device-token login, prior requests served in-session; fresh gateway start delimits the VAL-PERF-007 log window | `docs/PERF.md` |
| **NAS model** | **Synology DS420j** — user-supplied (2026-09-10). Not discoverable with the read-only test account (`SYNO.API.Info` / UserInfo expose no model; FileStation `getinfo` not privileged), hence recorded from the user rather than probed | user input; VAL-DEL-006 deferred note (now resolved) |
| **DSM / Photos version** | **DSM 7.4.1-90080** — user-supplied (2026-09-10; DSM auto-updates, so later patch releases may land after this date). Photos API surface as probed in API_MAP §1 | user input; VAL-DEL-006 deferred note (now resolved) |

## b) §1.1 性能预算（Budget results — details in docs/PERF.md）

| Budget | Measured (all recorded runs) | Verdict |
|---|---|---|
| 时间线首屏 ≤ 1.5s (VAL-PERF-001) | pre-D33: 4971/3512/3318 ms; **post-D33: 1681/1637/1684 + 1551/1614/1679 ms** (thumb component eliminated, ~26µs LRU hits) | **偏差已接受 (D34)** — residual = NAS `Item list` floor ~1.5s (D26); budget kept as target-hardware value, DS420j deviation accepted by user 2026-09-10 |
| 连续滚动 long tasks / 掉帧 (VAL-PERF-002) | 0 longtasks ≥100ms in all 3 runs; dropped ≤0.21% (<5%) | **PASS** |
| 滚动 heap 增长 ≤50MB (VAL-PERF-003) | +1 / +2 / +2 MB | **PASS** |
| 灯箱 heap ±10MB (VAL-PERF-004) | 0 / 0 / 0 MB | **PASS** |
| 筛选响应 ≤ 2s (VAL-PERF-005) | pre-D33: date 4817/3528/3677, camera 3368/3204/3212; **post-D33: date 1774/1125/1135, camera 1630/1543/1448 — all PASS** (frugality VAL-PERF-011 passes throughout) | **PASS** (after D33) |
| 时间轴跳转 2018 ≤ 1.5s + 无空白闪屏 (VAL-PERF-006) | post-D33: fetch-regime landing 1579/1902 ms; all-LRU landing instant (−1 sentinel, 0 post-release fetches); blank flash: none in every sample of every run | **timing 偏差已接受 (D34)** — same NAS floor as VAL-PERF-001; no-flash **PASS** throughout |
| NAS 压力 thumb ≤8 / list ≤2 (VAL-PERF-007) | whole-run log peaks: thumb **6**, list **2**; queued 0 everywhere | **PASS** |
| 拖轴 5s 列表请求 ≤1 (VAL-PERF-008) | 1 list request (post-settle page), 0 during drag | **PASS** |
| 首包 gzip < 300KB (VAL-PERF-009) | 70,824 B (69.2 KB) | **PASS** |
| 深分页降级 (D26) | offset=20000 p50 1572 ms → §5.3 按月定位 ENABLED | **PASS** (degradation works as designed) |
| 请求节俭 (VAL-PERF-011) | exactly 1 bucket + 1 list page + viewport thumbs per clean change window | **PASS** |
| 缩略图 immutable 缓存 (VAL-PERF-012) | re-entry: 0 network fetches, 0 NAS calls, `Cache-Control: public, max-age=31536000, immutable` | **PASS** |
| 结果记录 (VAL-PERF-010/013) | all budgets carry procedures + ≥3 runs (time/heap) or full-run samples, conditions inline | **PASS** |

## c) 验证区域结果（Validation-area outcomes）

From `validation-state.json` (mission artifacts), final state after the
final-delivery flips. "Pending" = the owning feature's validator has not yet
flipped the assertion from recorded evidence — NOT a recorded failure unless
explicitly listed.

| Area | Passed | Pending | Recorded failures / notes |
|---|---|---|---|
| AUTH (登录/会话) | 9 | 17 | none recorded; core journeys (device-token login, 401→inline re-login, did cookie) proven live in m0–m3 sessions |
| GW (网关) | 29 | 2 | none recorded; incl. real-NAS integration suite 278/278 (m4 docker-deploy), whitelist 403, FotoTeam 801 graceful DTOs |
| TL (时间线) | 2 | 27 | none recorded; the timeline grid/paging engine passed its unit + live runs in m1/m3 sessions |
| AXIS (时间轴) | 5 | 15 | none recorded; month-ticks + density bars live-verified 2026-09-10 |
| LB (灯箱) | 6 | 16 | none recorded; EXIF line format + open/navigate/close live-verified (final sweep) |
| FLT (筛选) | 29 | 1 | VAL-FLT-014's tag-year-tag leg **unassertable on this fixture** (no DSM auto year-tags — honest empty; `misc-tag-fixture-limitation`); intersection semantics proven on camera/date/folder |
| FOLDER (文件夹) | 16 | 0 | — |
| EX (M3 扩展) | 12 | 0 | shared-space + remember-state live-verified (2026-09-10) |
| UI (UI/UX) | 6 | 18 | none recorded; final sweeps VAL-UI-012/013/020/022 **31/31 checks PASS** on the real surface (2026-09-10): copy rules, formats, forbidden patterns, console hygiene |
| PERF (性能) | 10 | 3 | **VAL-PERF-001/005/006 timing breaches recorded** (NAS cold-thumb floor; `perf-budget-followup`); VAL-PERF-007 PASS (whole-run) |
| CROSS (跨域) | 12 | 5 | none recorded; robustness interleave VAL-CROSS-011 PASS |
| DEL (交付) | 6 | 0 | docker-deploy (VAL-DEL-001..004) + final-delivery (VAL-DEL-005/006) complete |

**Open failures recorded:** the three timing budgets
(VAL-PERF-001/005/006) fail on this NAS's cold-cache thumbnail floor
(~100–300 ms per cold thumb at the ≤8 semaphore). The client pipeline is
proven healthy (frugality + no-flash + warm-cache re-entry all pass). Fix
candidates (gateway-side bounded LRU thumb-byte cache, or formally re-scoping
the cold-cache budget) require a PRD §13 decision record — tracked as
`perf-budget-followup`; this acceptance report does NOT mark them passed.

**Mission-accounting gap (honest note):** several completed features own
assertions still marked pending in `validation-state.json` (e.g. TL/LB/AXIS/UI
areas) — the corresponding behavior was implemented and exercised in the
features' recorded sessions, but the per-assertion flips were never recorded.
These are follow-up bookkeeping work, not known failures; no assertion was
marked passed without evidence.

## d) 用户手动清单（User-manual checklist — deferred items NOT auto-validated）

The following were explicitly deferred (test-account/synthetic-library
limits) and were NOT validated by the mission; verify manually:

1. **共享空间（shared space）真实数据浏览** — the test account has no
   shared-space permission (all `SYNO.FotoTeam.*` → 801, mapped to honest
   empty DTOs). With a real account that has shared content: switch 「共享」 in
   the top bar; confirm timeline/folders/facet popovers show the shared
   library.
2. **人物（person/face）筛选** — the synthetic library has no faces. With a
   real library: open the 「人物」 popover, select a person, confirm only that
   person's photos remain (names matching the official Photos UI).
3. **实况照片（iOS Live Photos）** — synthetic pairs never merge on this DSM
   build (D29). With real iOS live photos: one grid cell with live badge per
   pair; lightbox plays the video part.
4. **官方播放器转码后的视频质量阶梯** — no video on the test build was ever
   transcoded; `/api/video/:id` always used the Download fallback. After a
   video is transcoded once by the official player, `/api/video/:id` should
   serve the Streaming rendition.
5. **「记住此设备」30 天过期** — the 30-day did-cookie lifetime was not aged
   through; after expiry the login should ask for TOTP again.
6. ~~**NAS 型号 + DSM/Photos 版本**~~ — **supplied 2026-09-10** (DS420j, DSM
   7.4.1-90080); recorded in §1.1 conditions above.
7. **标签（tag）筛选腿** — the test library exposes no usable tag facets
   (misc-tag-fixture-limitation, resolved as user-real-world validation
   2026-09-10; VAL-FLT-014 stays pending). With a real library: open the
   「标签」 popover, select a year tag, add a date range within the same year,
   confirm the intersection renders and 「清空」 restores the full library.

---

## PRD §11 验收用例 walk (13 cases)

| # | Case | Outcome |
|---|---|---|
| 1 | 2 万项库连滚 2 分钟，无 long task >100ms，heap ≤50MB | PASS (PERF-002/003) |
| 2 | 2023+标签 首屏 ≤2s，日志仅桶/count/一页/视口缩略图 | **日期腿 timing FAIL** (PERF-005); 请求节俭 PASS (PERF-011); 标签腿 unassertable（无标签数据 — D-recorded） |
| 3 | 灯箱切 30 张 heap ±10MB | PASS (PERF-004) |
| 4 | 新导入 60s 内桶刷新出现 | PASS (gateway integration: new-import visibility; D28 transient documented) |
| 5 | DSM 注销后内嵌重登回原位 | PASS (web-session-expiry + remember-state J3, 2026-09-10) |
| 6 | 拖轴到 2018 ≤1.5s 不闪屏 | timing FAIL / no-flash PASS (PERF-006) |
| 7 | 人物筛选 | deferred (manual #2 — no faces in test library) |
| 8 | 相册内容与官方一致 | N/A per D31 (album dimension hidden — this build ignores album_id) |
| 9 | 相机/镜头列表 + ILCE-7M4 筛选 | PASS (facet shapes + filter integration, real ids) |
| 10 | 多条件交集 + 清空复原 | PASS (FLT + final sweep clear journey) |
| 11 | 快拖 5 秒列表请求 ≤1，缩略图并发 ≤8 | PASS (PERF-008 + PERF-007) |
| 12 | 首包 <300KB | PASS (PERF-009: 69.2 KB) |
| 13 | 断 NAS：toast + 重试，已载格子不消失 | PASS (web-states NAS-down flows; TCP-forwarder recipes) |
