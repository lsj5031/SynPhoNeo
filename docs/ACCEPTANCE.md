# SynPhoNeo — 验收报告 / Acceptance Report (PRD §11, §14)

> **Historical record.** This document describes the web + gateway version, which was removed in `42a0cd5`. The `web/` and `gateway/` paths it names no longer exist; the app is now the native client in `client-nsh/`.

Historical acceptance snapshot for the SynPhoNeo mission (read-only fast
photo-browsing frontend for Synology Photos). Generated 2026-09-10
(final-delivery, droid-free semantic resume); §c/§d recomputed 2026-09-11
(finish pass) after the final raw-CDP browser sweep against the real NAS. It
does not represent fresh NAS acceptance of the current working tree.
The 2026-09-27 performance pass also replaces the old one-page axis landing
rule with complete visible-page loading and repairs the measurement runner.
Historical PASS rows below retain their original conditions and are not
acceptance evidence for that new implementation. See
[`PERFORMANCE-PLAN.md`](PERFORMANCE-PLAN.md) for its scope.

The original mission `validation-state.json` and raw budget artifacts are not included in this repository. This document preserves their historical summaries; see [PERF.md](PERF.md) for artifact availability and [PERFORMANCE-NEXT.md](PERFORMANCE-NEXT.md) for current measurement work.

Companion artifacts: [`docs/PERF.md`](PERF.md) (budget procedures + recorded
runs), [`API_MAP.md`](../API_MAP.md) (official-API ground truth),
[`README.md`](../README.md) (run/deploy docs).

---

## a) §1.1 测试条件（Test conditions）

| Condition | Recorded value | Source |
|---|---|---|
| Library | **20,066 items** seeded (20,003 photo + 63 video; per D29 the 3 synthetic live pairs never merge on this build — every seeded file is one item). During final sessions the live NAS total read 20,067–20,068 because of probe-image uploads (each exact-path-deleted after its probe) | seeding verification; probe summaries |
| Thumbnail readiness | `sm` thumbs confirmed ready across sampled offsets 0/6000/12000/19900 before every measurement session (probe + gateway-served 200s) | `thumbnail-status` probe, `docs/PERF.md` standard |
| Network | LAN, wired gigabit (NAS at `192.168.1.10:5000` over the local network) | environment |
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
| 首包 gzip < 300KB (VAL-PERF-009) | Historical `gzip -9` m4 run: 70,824 B; 2026-09-25 working-tree build: Vite reports 79.94 kB JS + 3.23 kB CSS = 83.17 kB gzip (build-size cross-check, not a fresh cold-load run) | **PASS** (both reported totals are below budget) |
| 深分页降级 (D26) | offset=20000 p50 1572 ms → §5.3 按月定位 ENABLED | **PASS** (degradation works as designed) |
| 请求节俭 (VAL-PERF-011) | exactly 1 bucket + 1 list page + viewport thumbs per clean change window | **PASS** |
| 缩略图 immutable 缓存 (VAL-PERF-012) | re-entry: 0 network fetches, 0 NAS calls, `Cache-Control: public, max-age=31536000, immutable` | **PASS** |
| 结果记录 (VAL-PERF-010/013) | all budgets carry procedures + ≥3 runs (time/heap) or full-run samples, conditions inline | **PASS** |

## c) 验证区域结果（Validation-area outcomes）

From `validation-state.json` (mission artifacts) — **recomputed 2026-09-11
(finish pass), after the 2026-09-10 final browser sweep flipped 41
assertions**. "Pending" here = deliberately deferred to user real-world
validation (§d) — NOT a recorded failure.

| Area | Passed | Pending | Recorded failures / notes |
|---|---|---|---|
| AUTH (登录/会话) | 26 | 0 | none; device-token login, 401→inline re-login, did cookie and the NAS-unreachable copy all live-verified |
| GW (网关) | 31 | 0 | none; real-NAS integration suite (m4 docker-deploy), whitelist 403, FotoTeam 801 graceful DTOs |
| TL (时间线) | 29 | 0 | none; timeline grid/paging journeys live-verified (final sweep) |
| AXIS (时间轴) | 20 | 0 | none; month-ticks + density bars live-verified 2026-09-10 |
| LB (灯箱) | 22 | 0 | none; EXIF line format + open/navigate/close live-verified (final sweep) |
| FLT (筛选) | 29 | 1 | VAL-FLT-014's tag-year-tag leg **unassertable on this fixture** (no DSM auto year-tags — honest empty; `misc-tag-fixture-limitation`); intersection semantics proven on camera/date/folder. Deferred to user validation (§d #7) — NOT flipped |
| FOLDER (文件夹) | 16 | 0 | — |
| EX (M3 扩展) | 12 | 0 | shared-space + remember-state live-verified (2026-09-10) |
| UI (UI/UX) | 24 | 0 | none; final sweeps VAL-UI-012/013/020/022 **31/31 checks PASS** on the real surface (2026-09-10): copy rules, formats, forbidden patterns, console hygiene |
| PERF (性能) | 13 | 0 | VAL-PERF-005 flipped PASS after D33 (6/6 runs ≤2 s, worst 1774 ms); VAL-PERF-001/006 closed on the D34 accepted-deviation record; VAL-PERF-007 PASS (whole-run) |
| CROSS (跨域) | 16 | 1 | robustness interleave VAL-CROSS-011 PASS. VAL-CROSS-007 needs a real photo import into the production library — deferred to user validation (§d #8) — NOT flipped |
| DEL (交付) | 6 | 0 | docker-deploy (VAL-DEL-001..004) + final-delivery (VAL-DEL-005/006) complete |
| **Total** | **244** | **2** | both pendings are deliberate user-validation deferrals, not failures |

**Former timing breaches — closed 2026-09-10 (was: VAL-PERF-001/005/006).**
D33 (gateway bounded LRU thumb-byte cache) eliminated the cold-thumb
component (first screen 4971 → 1551 ms best case; LRU hits ≈26 µs), which
flipped VAL-PERF-005 honestly (6/6 runs ≤2 s). VAL-PERF-001/006 stayed
~50–180 ms over the 1.5 s budgets: the residual is the serial NAS `Item list`
round trip (~1.5 s, D26) and PRD §6.4 forbids caching list pages, so the
budget is unreachable on this DS420j at any software fix. **D34** (PRD §13,
user decision 2026-09-10) keeps the 1.5 s values as target-hardware budgets
and records the DS420j deviation as accepted; both assertions are closed on
that record — NOT re-labelled as passes. Re-review path: hardware change →
re-run.

**Assertion-accounting sweep (2026-09-10).** The earlier bookkeeping gap —
several completed features owned assertions that were never individually
flipped — is closed by the raw-CDP browser sweep, which verified 41
assertions live against the real NAS and flipped exactly those with recorded
evidence. No assertion was marked passed without evidence; the two the
fixture cannot exercise stay `pending` by decision.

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
8. **新导入可见性（VAL-CROSS-007）** — the assertion needs a genuinely new
   photo in the production library. With the timeline open and idle, upload
   one photo into the correct `/Photos/YYYY/MM` folder; within ≤60 s (60 s
   bucket re-pull or window focus) the cell and its bucket count must appear
   without a reload, at the honest first-index position per D28 (the
   target-month placement follows DSM's asynchronous metadata pass, hours
   later). The mission deliberately did not write into the production
   library, so this stays pending until checked for real.

---

## PRD §11 验收用例 walk (13 cases)

| # | Case | Outcome |
|---|---|---|
| 1 | 2 万项库连滚 2 分钟，无 long task >100ms，heap ≤50MB | PASS (PERF-002/003) |
| 2 | 2023+标签 首屏 ≤2s，日志仅桶/count/一页/视口缩略图 | 日期腿 **PASS** post-D33 (PERF-005: 1125–1774 ms, 6/6 runs); 请求节俭 PASS (PERF-011); 标签腿 unassertable（无标签数据 — D-recorded; manual #7） |
| 3 | 灯箱切 30 张 heap ±10MB | PASS (PERF-004) |
| 4 | 新导入 60s 内桶刷新出现 | mechanism PASS (gateway integration suite: new-import visibility; D28 transient documented); the LIVE journey on the production library is unverified — VAL-CROSS-007 stays pending (manual #8) |
| 5 | DSM 注销后内嵌重登回原位 | PASS (web-session-expiry + remember-state J3, 2026-09-10) |
| 6 | 拖轴到 2018 ≤1.5s 不闪屏 | timing **D34 accepted deviation** (fetch-regime landing 1579–1902 ms; instant in the all-LRU regime) / no-flash PASS (PERF-006) |
| 7 | 人物筛选 | deferred (manual #2 — no faces in test library) |
| 8 | 相册内容与官方一致 | N/A per D31 (album dimension hidden — this build ignores album_id) |
| 9 | 相机/镜头列表 + ILCE-7M4 筛选 | PASS (facet shapes + filter integration, real ids) |
| 10 | 多条件交集 + 清空复原 | PASS (FLT + final sweep clear journey) |
| 11 | 快拖 5 秒列表请求 ≤1，缩略图并发 ≤8 | PASS (PERF-008 + PERF-007) |
| 12 | 首包 <300KB | PASS (historical PERF-009: 69.2 KB; 2026-09-25 Vite build reports 83.17 kB gzip) |
| 13 | 断 NAS：toast + 重试，已载格子不消失 | PASS (web-states NAS-down flows; TCP-forwarder recipes) |
