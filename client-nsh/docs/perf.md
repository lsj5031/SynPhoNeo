# 性能基线

来源要说清：下面前两张表都是**打桩数据**（`test/fixtures/`，本机回环，零网络延迟），
只有表里标了「真 NAS」的那几行是真机数字。重新生成：

```bash
cd client-nsh
nsh test test/browse.test.tsx --trace      # 无头，数字是 JS commit / 首帧
nsh run --target windows                   # 另开一个终端，真实 Windows 窗口
nsh test test/.visual/01-timeline.test.tsx --attach --fps
```

## 一、冷启动与首帧（无头，打桩）

`--trace` 的 `perf first frame`，`open()` 到登录框可交互：

| 指标 | 第一次 open | 第二次 open（同一次 test run） |
| --- | --- | --- |
| 首帧 eval | 3.64 ms | 2.65 ms |
| 首帧 total（含 JS 求值 + 提交） | 5.11 ms | 3.72 ms |
| 首个 commit | 64 ops / 0.68 ms / 46 mount items | 64 ops / 0.36 ms |

## 二、交互（无头，打桩 120 张/页）

| 操作 | trace 里的 commit | 说明 |
| --- | --- | --- |
| 输入密码（一次键入） | 78 ops / 0.29 ms | 只有输入框那一条重绘 |
| 点「登录」→ 403 → 验证码框 | 3 ops / 0.14 ms | 只换表单，不动网格 |
| 验证码通过 → 网格首屏 120 张 | **819 ops / 1.76 ms**（650 mount items） | 全量首屏，最重的一次提交 |
| 打开一张（灯箱） | 152 ops / 0.49 ms | 121 items |
| `→` 切下一张 | 152 ops / 0.80 ms | 含换图 |
| 列表滚动一帧 | 152 ops / 0.42–0.65 ms（121 items/帧） | `List` 复用单元格 |
| 滚到 80% → 追加第二页 | 133–152 ops / 0.44–0.58 ms | 追加 60 张 |

判定线：一次 commit < 16 ms 才不掉帧。以上最差 1.76 ms，打桩数据下余量很大。

## 三、真实 Windows 窗口（打桩网络，`--target windows`）

`nsh test test/.visual/01-timeline.test.tsx --attach` 时应用自己的 `[perf]` 日志：

| 指标 | 数值 |
| --- | --- |
| 登录 + count | 1577 ms |
| 首屏 120 张列表 | 1594 ms |

这两行把真实窗口的渲染和（空的）缩略图请求都算进去了，和上面无头的 JS 数字不是一回事，
不要混着比。

## 四、真 NAS（上一轮实测，仅作对照）

来自 `README-nsh.md` 的旧测量，口径是本机假 NAS（注入 18–35 ms 延迟、640×480 PNG、2 万条）：

| 指标 | 冷启动 | 第二次 |
| --- | --- | --- |
| 登录 + 总数 | 6 ms | 5 ms |
| 首页 120 张 | 7 ms | 9 ms |
| 第一张缩略图显示 | 289 ms | 277 ms |

**真 NAS 上的首屏时间仍未测**，要等 `real-nas-smoke.md` 跑完再补。

## 五、真 NAS（2026-12-08）

用应用自己落盘的会话直接发请求，**没有重新登录**（不经过密码和验证码）。库总数 20,067。
测量的机器与 NAS 同一局域网，`http` 明文端口。

| 指标 | 数值 | 备注 |
| --- | --- | --- |
| 会话快照 | 323 B，解密成功，sid 与 did 都在 | 加密文件读得出来就说明重启后的恢复路径可用 |
| sid 剩余有效期 | 24.0 h（滑动） | 每次成功调用都往后推 24 h |
| did 剩余有效期 | 30.0 d | |
| 会话存活检查 | `UserInfo me` → 成功 | 这就是重启时应用发的那一发 |
| `Browse.Item count` | **134 ms** | 20,067 张 |
| `Browse.Item list` 120 张 | **中位 222 ms**（210 / 222 / 665） | 三次串行，取中位；第三次含冷缓存抖动 |
| `Thumbnail` xl（第一张） | **67 ms / 79,948 B**（JPEG） | 单请求，未走应用缓存 |

和打桩数据的差别：

- **列表差约 40 倍**（222 ms vs 5 ms）。打桩是回环内存返回，真机这一步是 NAS 读索引 + 局域网传输，
  客户端侧 JS 提交成本没变——`--trace` 里首屏 commit 仍是 1.76 ms。所以首屏慢在网络与 NAS，不在渲染。
- **缩略图从“不存在”变成 67 ms／78 KB**。打桩不提供图片，所以之前网格截图里格子是空的。
- count（134 ms）比 list（222 ms）只快一点，说明这台 NAS 上“数个数”本身也不是零成本，不适合频繁轮询。
- 以上都是**单次采样的量级**，不是压测；NAS 端磁盘缓存、并发会话数都会改变这些数。

## 六、时间线（2026-12-08，打桩 20,067 张）

同一台机器、同一次会话里量两遍：先用 `5279b5b`（平铺网格，`git show HEAD:client-nsh/src/library.tsx`
临时换回去跑一遍）再用本轮的时间线代码，口径一致才有可比性。命令：

```bash
nsh test test/browse.test.tsx --trace      # 冷启动、首屏、滚动一帧
nsh test test/timeline.test.tsx --trace    # 20,067 张的滚动、拖动、翻页
```

| 指标 | 平铺网格（`5279b5b`） | 时间线（本轮） |
| --- | --- | --- |
| 冷启动首帧 eval / total | 3.25 ms / 5.06 ms | 3.58 ms / 4.94 ms |
| 首屏 120 张那一次 commit | 819 ops / 1.60–2.01 ms | 811 ops / 0.87 ms |
| 滚动一帧（含追加一页） | 152 ops / 0.47–0.62 ms | 906 ops / 0.79–1.04 ms |
| 20,067 张滚动时的窗口重建 | — | 120 次，中位 **1.53 ms**、p95 2.70 ms、最大 7.61 ms，无一次 >16 ms |

怎么读：

- **冷启动没有变差**：eval 3.58 vs 3.25 ms、total 4.94 vs 5.06 ms，都在同一次运行的抖动范围内
  （两次 open 的差就有 ±0.4 ms）。时间线在登录屏上不建任何格子。
- **滚动一帧的 ops 变多**（152 → 906），因为跨过一行时整屏窗口重新生成（约 10 行 × 10 格）；
  但在行内滚动不发新 commit，所以真正掉帧的风险点是「跨行」那一下，而它中位 1.53 ms、最坏 7.61 ms。
  平铺网格靠复用单元格，单帧更便宜，但一次要建 20,000 个格子的列表，窗口一大就贵在别处。
- **首屏 commit 反而更便宜**（0.87 vs 1.60–2.01 ms）：时间线一屏只挂视口 ±3 行，约 80 个格子，
  不是 120 个。
- 数字都是**无头引擎 + 打桩网络**；真机的网络与缩略图耗时见第五节，别混着比。

真机上的一次数据面测量（同一天，`Browse.Timeline get` + 四页 `Browse.Item list`，走应用落盘的会话）：

| 请求 | 耗时 | 结果 |
| --- | --- | --- |
| `Browse.Item count` | 1,370 ms（同一会话早先一次是 134 ms，NAS 忙闲差别很大） | 20,067 |
| `Browse.Timeline get`（`offset=0&limit=10000`） | 920 ms（早先 1,416 ms） | 190 chunk / 3,082 天 / 合计 20,067（无未标注日期） |
| `Browse.Item list` offset 0 / 120 | 404 ms / 590 ms | 120 张，拍摄时间严格倒序 |
| `Browse.Item list` offset 9,960 | 490 ms | 120 张，2023-04-04…2023-04-15 |
| `Browse.Item list` offset 19,947（最后一页） | 493 ms | 120 张，2017-01-02…2017-05-16，没有缺失 `time` 的行 |

结论：`SYNO.Foto.Browse.Item list` **没有**按月/按日聚合的参数，分页只能按 offset 硬拉；月份分布走
`SYNO.Foto.Browse.Timeline get`，客户端按 `(year, month)` 去重后求和（`gateway/src/mapping/buckets.ts`
的同一套做法），再据此算每个月的 `offset`。这就是时间线的数据模型，`docs/parity.md` 的两行也据此写。

## 七、筛选与关键词搜索（2026-12-08）

### 真机上的请求耗时（单次采样，走落盘的会话）

| 请求 | 耗时 | 结果 |
| --- | --- | --- |
| `count_with_filter {}` | 3,780 ms（第一次）/ 653 ms（随后同条件） | 20,067 |
| `count_with_filter time=[2023-01-01…01-31]` | 653 ms | 334 |
| `Timeline get_with_filter time=[2023-01]` | 200 ms | 3 chunk / 28 天 / 合计 334（与 count 一致） |
| `count_with_filter time + folder_filter` | 136 ms | 0（该文件夹没有 2023 年 1 月的照片，与关系成立） |
| `Search.Search count_item keyword=IMG_2026` | 4,746 ms | 1,596 |
| `Search.Search count_item keyword=IMG_20260828` | 2,957 ms | 13 |
| `Search.Search list_item keyword=IMG_2026 limit=3` | 110 ms | 3 行，文件名都含关键词 |

要点：

- **筛选的代价在 NAS，不在客户端**：`count_with_filter` + `get_with_filter` 一次筛选是几百毫秒到几秒，
  同一个参数第二次就快（NAS 侧缓存）。客户端只发两个请求，没有本地遍历两万条。
- **关键词是另一条路，而且慢**：`Search.Search` 的 `count_item` 2.9–4.7 s，`list_item` 110 ms。
  所以界面在输入的那一刻就写「搜索中…」，300 ms 后才真正发请求（烧键防抖），结果回来才显示数字。
  真机上用户看到的是「搜索中…」持续 3–5 秒，这是 NAS 的速度，不是客户端卡住。
- 相册维度在真机上被静默忽略（`album_id` 传了仍 20,067），所以没有为它做请求；见 `docs/api-probe.md`。

### 打桩（无头）下的 commit

`nsh test test/filter.test.tsx --trace`，六个用例（日期、文件夹、标签、组合、关键词、真机分布）：

| 指标 | 数值 |
| --- | --- |
| commit 次数 | 98 |
| 中位 | 0.46 ms |
| p95 | 1.71 ms |
| 最大 | 2.24 ms |
| >16 ms 的 commit | 0 |
| 冷启动首帧 eval / total | 3.66 ms / 5.10 ms（与第六节同一量级） |

关键词在打桩网络上从键入到结果：**432 ms**（含 300 ms 防抖），「搜索中…」在键入的同一帧就出现。

## 八、密度、记住视图、切换账号与 EXIF（2026-12-08）

### 真机（走落盘的会话，单次采样）

| 请求 | 耗时 | 结果 |
| --- | --- | --- |
| `Browse.Item get_exif id=[id]` | 208 / 92 / 98 ms | 7 个键（厂商、机型、镜头、时间…） |
| `SYNO.Foto.Download download unit_id=[unit]`（GET） | 126 / 86 / 74 ms | `image/jpeg`，64,664 / 63,613 / 60,212 B |

要点：

- **EXIF 是打开灯箱时的一次小请求**（100–200 ms），不阻塞看图：图片先出，行后填；
  取不到就把行留空，不影响看图。只在打开时取一次，左右切换才发下一次。
- **原图不经过应用内存**：直接把 `Download` 的 GET 链接交给系统程序，应用只付一次
  `openUrl` 的开销（微秒级），文件多大都与窗口无关。这就是「不要顺手做缩略图缓存」之外的原则——
  客户端不替 NAS 下载、也不缓存原图。
- **密度切换**是纯客户端重建：一行格子数与格子尺寸变了，`rows` / `starts` 重算一次，
  再按锚定的那张照片 `scrollTo`。同一次操作里不发任何网络请求；筛选、页码、已加载的页都保留。
- **记住视图**每 400 ms 最多写一次 `view.json`（一个几百字节的 JSON），滚动一屏只写一次；
  切换账号时删掉（那是上一个账号的「看到哪」）。
- **切换账号**只发一次 `SYNO.API.Auth logout`，随后删会话文件、丢弃客户端 sid、删 `months.json`
  与 `view.json`，回可编辑的地址 + 账号 + 密码表单；之后不再有 Photos 请求（打桩用 `requireSid` 保证：
  带空 sid 的请求会被答 119）。地址或账号真的变了才清缩略图缓存；同一账号重新登录保留。

### 打桩（无头）下的 commit

`nsh test test/density.test.tsx --trace`，一次密度切换的重建：

| 指标 | 数值 |
| --- | --- |
| 重建 commit | 264 / 474 ops，0.42 / 0.71 ms |
| 首帧 eval / total | 3.75 ms / 4.82 ms（与第六节同一量级） |
| 切换中的网络请求 | 0 |
| 滚动一个 tick 的 commit | 187 / 214 ops，0.13 / 0.16 ms |

`test/remember.test.tsx` 里「重开回到原处」在打桩上从挂载到落在第 41 张：约 **0.5 s**
（其中两次 `count` + `get` 是 NAS 的往返；真机上按上面第四、六节的数字）。

## 九、缩略图缓存：真机的冷启动与热启动（2026-12-08）

同一份落盘会话、同一台真 NAS、同一次构建，`nsh run .` 各跑 40 秒；跑前删掉
`%APPDATA%\io.github.lsj5031.synphoneo\cache`，日志里的 `[thumb] net …` 是每一张真正走了网络的缩略图（测量时的开发构建还有这一行；打包版只留 `[perf]`）。

| 指标 | 冷启动（缓存空） | 热启动（缓存里 42 张） |
| --- | --- | --- |
| 缩略图网络请求 | **42** | **0** |
| 缩略图字节 | 2,100,292 B（2.0 MB，平均 48.8 KB/张） | 0 |
| 单张耗时 | 299 / 827 / 1,129 ms（min / p50 / max） | 磁盘读，毫秒级 |
| 42 张合计耗时 | 32.2 s（并发发出，不是串行等待） | 0 |
| 首张上屏 `first-thumb` | 7,991 ms | **1,081 ms** |
| 首屏 120 张就绪 | 7,678 ms | 1,061 ms |
| `Browse.Timeline` | 7,479 ms | 863 ms（NAS 侧元数据缓存，不记在缩略图头上） |
| 磁盘占用 | — | 2,140 KB（`cache/`，42 个 `.jpg` + `index.json`） |

**热启动省掉的**：42 次请求、**2.0 MB** 流量、首张图快了 **6.9 s**（7,991 → 1,081 ms），
首屏整页快了 **6.6 s**。按一屏 80 张算，冷启动是 80 × 48.8 KB ≈ **3.9 MB**（这台 NAS 的 `m`
尺寸平均 49 KB；任务里估的 78 KB/张 是更大的缩略图）。

要点：

- **热启动里网络只做元数据**：`count` 与 `Timeline get` 仍要走 NAS（863 ms，NAS 自己会缓存），
  缩略图那一块是 0 请求——这就是「第二次启动省掉多少」的全部来源。
- **命中就画**：对象 URL 由内存里的字节建好，`Image` 不经过网络；测试里热启动后
  `id:tile-loading` 的占位数为 0。
- **冷启动并发**：42 张一起发出，NAS 单张 p50 827 ms，合计 32 s 是「并行请求的延迟之和」，
  不是用户等的时间；用户等到的是首张 7,991 ms（含前面 7.5 s 的元数据）。
- **异步写盘不挡画面**：缩略图先建对象 URL 上屏，再 `put` 落盘（临时文件 + rename），
  所以「首张上屏」不需要等磁盘。
- **LRU 的上限是字节**：默认 2 GB（`nas.config.json` `cacheBytes`），按 `index.json` 里的
  最近访问时间淘汰，屏幕上那一屏（与下一屏）永远在保护集里——预算再小也不会把正在看的图删掉。

## 十、冷启动首屏（2026-12-08，真 NAS）

第九节留下的问题是明确的：热启动 1.08 s，冷启动首张 **7,991 ms**，而 7,479 ms 花在
`SYNO.Foto.Browse.Timeline` 上——也就是「用户盯着空网格等 NAS 报月份」。这一节先量清楚
缩略图这一侧到底能压到多少，再把首屏从「等全部元数据」里拆出来。

### 10.1 并发：同一批 42 张，1 / 4 / 8 / 16 并发

真机、真 `version=2` 缩略图接口、现成会话，同一批 42 张 `m` 各跑一遍（`concurrency.mjs`，
没进仓库；`version=6` 会返回 `{"error":{"code":104}}`，不能用）：

| 并发 | 42 张总耗时 | 首包 | 单张中位 | 失败 | 备注 |
| --- | --- | --- | --- | --- | --- |
| 1 | 1,935 ms | 50 ms | 45 ms | 0 | 串行，延迟叠加 |
| 4 | 892 ms | 63 ms | 78 ms | 0 | |
| **8** | **912 ms** | 62 ms | 163 ms | 0 | 总耗时与 4 并发持平，正好是第一行 8 张一波到齐 |
| 16 | 1,029 ms | 82 ms | 381 ms | 0 | 单张中位翻倍，总耗时开始变差 |

结论：**8** 是拐点——4 已经接近地板（892 ms），8 保持同一水平（912 ms）但把「一行」
放进了同一个波次，16 开始让 NAS 排队（单张中位 163 → 381 ms，总耗时回升到 1,029 ms）。
所以 `src/thumbs.ts` 里：

```ts
/**
 * How many thumbnail requests may be in flight at once. Measured on the NAS
 * (2026-12-08, docs/perf.md §10): the same 42 tiles at each level took 1.94 s at
 * 1, 0.89 s at 4, 0.91 s at 8 and 1.03 s at 16, with the per-tile median rising
 * from 78 ms to 381 ms. Past 8 the NAS just queues, so 8 is where the curve knees
 * — and an 8-tile first row arrives in one wave.
 */
export const THUMB_CONCURRENCY = 8;
```

这个上限不是「看起来合理」的 6：4 与 8 的总耗时在噪声内（892 vs 912 ms），而 8 恰好等于
一行的张数，第一行因此一次到齐；16 已经能稳定测出劣化。

### 10.2 m 与 xl 两档值不值得分

同一批 12 张，`m` 与 `xl` 各测一遍（真机，同一时刻）：

| 尺寸 | 平均字节 | 单张中位 | 一屏 80 张估算 |
| --- | --- | --- | --- |
| `m` | **49.6 KB** | 170 ms | 3.9 MB |
| `xl` | 73.1 KB | 149 ms | 5.7 MB |

结论：**值得分**。字节差 47%（每屏差约 1.8 MB），耗时倒是没有差别（都在 NAS 的单张延迟噪声里）。
所以格子用 `m`、灯箱用 `xl`，两档各自缓存（键 = `unit_id` + 尺寸 + `cache_key`），
滚动的流量只花在 `m` 上。

### 10.3 首屏不再等月份

冷启动的大头不是缩略图，而是 `Browse.Timeline`。改法（`src/library.tsx`）：

1. `reload()` 先发第一页 `Browse.Item`（120 张），**和** `count` / `Timeline` 并行；
2. 第一页一到，就用它的照片按拍摄月份临时分节画出来（`bucketsOfItems`），总数先用
   这批的长度，月份条、时间轴、格子立刻可用；
3. 真正的 `Timeline` 到达后替换成真实月份结构，并把**顶部那张照片**锚回去（`pendingAnchor`
   → 同一张仍在第一行），不跳位；
4. 缩略图请求按优先级排：视口内 `priority 0`，视口外（±1 屏）`priority 1`；
5. 滚动时 `retain(窗口内)` 把队列里已经不在窗口内的请求全部丢掉（已经在飞的 8 个会跑完并进
   缓存，不会被浪费）——NSH 这一层没有可靠的 `AbortController`，所以「取消」= 丢掉还没发出去的。

真机（同一天、同一份落盘会话、`nsh run .` 各 40 秒，跑前删 `%APPDATA%\io.github.lsj5031.synphoneo\cache`）：

| 指标 | 第九节（旧） | 现在（三次冷启动） | 热启动 |
| --- | --- | --- | --- |
| 第一页 120 张（`[perf] provisional`） | 7,678 ms（等同 Timeline） | **698 / 718 / 732 ms** | 818 ms |
| 首张缩略图上屏（`first-thumb`） | 7,991 ms | **807 / 819 / 834 ms** | 837 ms |
| `count` | 与 Timeline 同一个 `Promise.all` | 484 / 606 / 686 ms | 836 ms |
| `Browse.Timeline` | 7,479 ms | 1,141 / 1,255 / 1,380 ms | 1,470 ms |
| 冷启动缩略图请求 | 42 | 42 | 0 |
| 磁盘缓存 | — | — | 2,140 KB |

**首屏 7,991 → 807 ms（约 9.9 倍），热启动 1,081 → 837 ms，没有变差。**

老实说清楚两件事：

- 上表三次冷启动里 NAS 的元数据缓存是热的（同一小时内跑过）。当天**第一次**跑、NAS 自己的
  `Browse.CountOnly` 还是冷的时候，`count` 是 3,427 ms、首屏 3,612 ms、首张 3,838 ms——
  仍然比旧的 7,991 ms 好，但**不是** ≤1.5 s。这一段是 DSM 单次查询的耗时（3.4 s 只为数一个
  20,067），客户端只能并行、不能消灭；要更快只剩「上次的月份结构先拿来画」这种跨会话缓存，
  这一轮没做。
- 「首屏」按第一行到齐算：`provisional` 之后第一页的 8 张 `m` 以 8 并发发出，真机上在
  `first-thumb` 前后 100–200 ms 内到齐；测试里用「前 8 张慢、其余快」验证了这一点。

### 10.4 断言（`test/firstpaint.test.tsx`、`test/thumbs.test.tsx`、`test/thumbcache.test.tsx`）

- **不等月份就画**：`Browse.Timeline` 打桩延迟 3 s，1.5 s 内 `id:tile` 已建好（>10 个）、月份条
  有字；此时滚动网格仍然有格子；月份到达后时间轴出现 2017…2026，说明临时视图被真实月份替换。
- **首屏不等全部缩略图**：第一行 8 张各慢 700 ms（打桩网络一次只答一个请求，8 张 ≈5.6 s），
  其余 5 ms——网格立刻可交互，点开不在慢行里的 `IMG_00009` 能进灯箱；慢行到齐后其余格子继续填。
- **并发上限**：打桩网络记录同时在飞的请求，客户端自己的峰值 `maxactive` ≤ 8 且 ≥ 4（`ThumbService`
  的 `stats().active`/`peakActive`）。
- **取消/不重试**：以 300 ms 延迟把队列压住，快速滚过约 210 张照片，队列峰值 ≤ 60（约一屏），
  实际发出的请求 51 个；模型层另有一条：60 张排队后 `retain([一张])`，只有已在飞的 8 个 +
  这一张被请求，中间的 `900120` 从未发出，队列归零。
- 缓存原有的 LRU、原子性、截断丢弃、失效 7 条继续通过；`bash scripts/accept.sh` **62 tests: 62 passed**。

## 十一、月份结构缓存：启动不再数 20,067（2026-12-08，真 NAS）

第十节留下的那一句——「要更快只剩『上次的月份结构先拿来画』这种跨会话缓存」——这一节就是它。
缓存的是**月份结构**（总共多少张 + 每月多少张 + 该月的日桶骨架 + 最早最晚时间戳），不是图片。

### 11.1 文件

`%APPDATA%\io.github.lsj5031.synphoneo\months.json`，与 `nas.config.json`、`view.json` 同目录，
**不塞进** `nas.config.json`。真机 20,067 张 / 116 个月时 **11,999 B**（约 12 KB）：

```json
{"version":1,"createdAt":1796716331608,"identity":"<sha256 64 hex>","total":20067,
 "months":[{"key":"2026-8","year":2026,"month":8,"count":213,"days":28,
            "firstAt":1785542400,"lastAt":1787961599}]}
```

- `identity` 是 `sha256(地址 ＋ 账号)` 的小写十六进制，**不是**地址、账号、sid 或 did；
  文件里只有版本、时间、这个哈希、总数和月份表，没有任何凭据。
- `firstAt` / `lastAt` 是该月最早那天的 00:00 与最晚那天的 23:59:59（秒），
  增量校验的 `from` 就取最新月份的 `firstAt`。
- 写文件是**临时文件 + 原子改名**（复用 `src/remember.ts` 的 `fileDisk`），断电不会留半截。

### 11.2 启动路径

1. 读 `months.json`：命中（版本对、能解析、`identity` 与本机本次的 NAS/账号一致）就
   `applySections` 画月份条，日志 `[perf] months-cache <ms> total=… months=… age=…m`；
2. 后台 `count({...from})` ＋ `buckets({...from})` 只问**最新月份起点之后**，把答案并进缓存
   （月份按 key 替换、区间内变空的月份删掉、更早的月份原样保留，`total` 按同一个差量走，
   没有日期的照片仍然留在总数里），日志
   `[perf] months-check <ms> total=… was=… months=… changed=…`；
   有变化才重画，并且不改动顶部那张照片；
3. 没有缓存（首次）或缓存失效时，走原来的全量 `count` ＋ `Timeline`，**结束时写缓存**；
4. 失效即丢弃重建、绝不报错：schema 版本不符、JSON 损坏、`identity` 不符（换 NAS / 换账号）、
   切换账号（`switchAccount()` 里 `months.clear()`）——文件删掉，界面照常起来。

只在「整个库」视图用缓存；带筛选/关键词时会话里第一次查询照旧问 NAS（缓存的只有全库结构）。

### 11.3 三次启动（真 NAS，20,067 张）

同一台机器、同一天、`nsh run` 各 40 秒，日志取应用自己的 `[perf]` 行（`startedAt` 是模块加载时刻）：

| 指标（日志行） | ① 无缓存（冷） | ② 有缓存、无新增 | ③ 有缓存、增删一张（桩库） |
| --- | --- | --- | --- |
| 会话恢复（`[perf] auth`） | 1,904 ms / 209 ms | 207 / 210 ms | 11 ms |
| **启动→月份条可交互**（`months-cache` 或 `timeline`） | **4,686 / 1,471 ms** | **224 / 227 ms** | **17 ms** |
| **启动→首屏 120 张**（`first-page`） | 3,847 / 1,121 ms（先用第一页临时分节） | **691 / 1,636 ms** | 22 ms |
| 后台增量校验（`months-check`） | — | 499 / 1,496 ms（`changed=false`） | 21 / 23 ms |
| 缓存文件 | 写入 11,999 B | 原样（只更新 `createdAt`） | 20,067 → 合并后仍 20,067 |

同一个指标两次的差就是这台 NAS 的抖动（冷启动第一次 `auth` 1,904 ms 是 NAS 自己冷，
第二次 209 ms；首屏 691 vs 1,636 ms 同理）。所以：

- **300 ms 的目标达到了，但不是「从双击 exe 算」**：`months-cache` 的 224 / 227 ms 从应用
  **模块加载**算起，其中约 205 ms 是恢复会话（`UserInfo me` 那一发），读缓存并画完月份条本身
  只占 ~17 ms。窗口显示、宿主启动都在这个数字之外，打包后的 exe 只会更晚一点。
- **冷启动没有变快，也没变慢**：无缓存时仍是 1,471–4,686 ms（第 `count`/`Timeline` 决定），
  与第十节同量级；只是现在顺便把结构写进了磁盘，下一次起就快。
- 有缓存时首屏 120 张从 1,121–3,847 ms 降到 691–1,636 ms：月份条不再等 NAS，
  第一页 `Browse.Item` 一到就能按真实月份分节画出，不需要临时分节再替换。

**测法**（可重跑）：

```bash
# 一个干净的 profile：真机配置 + 落盘会话，但不带 view.json，避免「记住视图」干扰
# %APPDATA%\io.github.lsj5031.synphoneo 里的 nas.config.json / session / session.key 复制到 $PROF/appdata/io.github.lsj5031.synphoneo
APPDATA=$PROF/appdata LOCALAPPDATA=$PROF/local nsh run > $PROF/cold1.txt 2>&1 & sleep 40
grep '\[perf\]' $PROF/cold1.txt          # ① 冷：count → provisional → first-page → months/timeline
rm $PROF/appdata/io.github.lsj5031.synphoneo/months.json   # 清掉缓存，再跑一次 = 冷启动第二次采样
APPDATA=$PROF/appdata LOCALAPPDATA=$PROF/local nsh run > $PROF/warm1.txt 2>&1 & sleep 40
grep '\[perf\]' $PROF/warm1.txt   # ② 热：months-cache → first-page，后台 months-check
```

第 ③ 次要**在 NAS 的真库里加/删一张照片**，这一轮没有动用户的库（只读客户端，改库不可逆）。
替代做法是真二进制 + 桩 NAS（`merge-stub.mjs`，库内容放在 `state.json`，可以两次启动之间改）：
把复制出来的会话重新指向 `http://127.0.0.1:5311`（`retarget-session.mjs`：同样 AES-GCM、
同样的 `sha256("synphoneo-session-store:" + session.key)` 派生），启动 → 写缓存（100 张 / 3 个月），
把 8 月的 30 改成 31 → 再启动：

```
[perf] months-cache 17ms total=100 months=3 age=1m
[perf] first-page 22ms rows=101 total=100
[perf] months-check 21ms total=101 was=100 months=3 changed=true
```

改回 30 再启动：`[perf] months-check … total=100 was=101 … changed=true`，缓存总数回到 100。桩是回环，所以这
一栏的毫秒数只能说明「合并走通了」，不是 NAS 上的耗时；真机上的等价数字是第 ② 栏。

### 11.4 已知边界

- 增量只问**最新月份起点之后**：旧月份里删掉一张（例如 2023 年的），要等那个月被重新查询
  （换筛选、或清掉 `months.json` 全量重建）才会反映出来；总数因此可能偏大一张，界面不崩。
- 缓存只对全库视图有效；有筛选时照旧现算（筛选结果的月份结构不是全库结构）。
- 测试运行时没有数据目录（`MONTHS_PATH === ""`），`MonthStore` 是空操作，
  除非像缩略图缓存那样注入一个；`test/months.test.tsx` 用内存盘跑 12 条（往返、schema、
  损坏、换账号、增/删/新月/变空、区间外的月份不动、NAS 忽略区间、无日期照片、排序）。

### 11.5 断言

`test/months.test.tsx` 新增 12 条；`bash scripts/accept.sh` **89 tests: 89 passed**（含前几轮的 77 条）。

## 十二、保活阶梯与静默重登（2026-12-08）

心跳不再是固定 5 分钟：`src/keepalive.ts` 把间隔做成一条阶梯，目标是「尽量少唤醒 NAS（硬盘能睡），
又不掉线」。

| 情况 | 下一次探测在 | 说明 |
| --- | --- | --- |
| 会话正常 | 5 → 10 → 20 → 40 分钟，封顶 40 | 每次成功往上走一级，`[perf] keepalive ok` 行带 `step` 与 `wait` |
| 会话失效（119/401） | 回退一级，写进 `nas.config.json` 的 `keepAliveMinutes` | 下次启动直接从这一级开始（重启不再从 5 分钟重新爬） |
| 网络失败（NAS 关机、不在家、Wi-Fi 断） | 1 → 2 → 5 → 15 分钟，封顶 15 | 阶梯不动；恢复后立刻补一次确认探测（只一次），再回到正常节奏 |
| 机器睡眠唤醒 | 迟到超过「等待时长 + 60 s」的定时器只补探一次 | 不会连发一串请求 |

真机上的表现（`nsh run` 的探针跑一段，`[perf] keepalive` 行，打桩 NAS，1 分钟压缩成 1 ms 才有这段日志）：

```
[perf] keepalive ok step=10m wait=10m offline=0
[perf] keepalive ok step=20m wait=20m offline=0
[perf] keepalive ok step=40m wait=40m offline=0
[perf] keepalive ok step=40m wait=40m offline=0
```

会话被回收那一次，先静默重登、再降一级：

```
[perf] relogin 16ms
[perf] keepalive expired step=5m wait=5m offline=0
```

网络断掉之后（阶梯保持 5 分钟，只是退避）：

```
[perf] keepalive offline step=5m wait=1m offline=1
[perf] keepalive offline step=5m wait=2m offline=2
[perf] keepalive offline step=5m wait=5m offline=3
```

（15 分钟那一级要再等 5 分钟才到，探针跑的时间没到。）

### 12.1 静默重登

会话真失效时（心跳 119、启动恢复会话 119、页面请求 401），先用内存里这次登录的密码、否则用系统密钥库里的
密码，带上原来的 did 走一次正常登录：

- 成功：`[perf] relogin <ms>` 一行，界面不动（网格、滚动位置、已缓存的缩略图都留着），后续请求用新 sid；
- 失败（密码改了、账号被禁）：界面底部出现一条**非模态**提示条「会话已过期，自动续期没成功。已缓存的缩略图
  仍可浏览。」加一个「重新登录」按钮，点开就是预填好的「地址 + 账号 + 密码」表单；
  同时**停止探测**，不会拿错密码反复登录。

### 12.2 断言

`test/keepalive.test.tsx` 7 条（5/10/20/40 阶梯与封顶、降级并写回 ceiling、1/2/5/15 退避、恢复后只补一次、
睡眠只探一次、stop 取消）；`test/relogin.test.tsx` 2 条（静默续期一次、失败只提示不循环且网格还在）；
`test/vault.test.tsx` 7 条与 `test/credentials.test.tsx` 3 条见 `docs/credentials.md`。

## 十三、灯箱与滚轮（2026-12-09）

真机验收时两个数字上的问题：灯箱一片黑，时间线滚轮「像在爬」。都是先量、再改。

### 13.1 灯箱：请求是通的，画出来的东西没有

`%APPDATA%\io.github.lsj5031.synphoneo\logs\app.log` 里，那一次打开灯箱**没有任何 HTTP 失败**：请求都成功了，
所以不是鉴权、不是端点。原因在取图这一层：

```
const viewerSrc = computed(() => thumbSrc(item, item.ready.xl ? "xl" : "m"));
// thumbSrc → ThumbService.url(item, size) → this.urls.get(thumbKey(item, size)) ?? ""
```

`ThumbService` 只在 `want()` 之后才把字节发布成 object URL；而整个客户端**从来没有对 `"xl"` 调用过
`want()`**（网格只要 `"m"`，`step()` 也只预取 `"m"`）。于是 `url(item, "xl")` 永远返回 `""`，
`<Image src="">` 什么都不画，背景的 `bg-media` 就是那块黑。元信息、尺寸、`打开原图` 全都正常，因为它们
不经过这条路径 —— 和截图一致。测试也没抓到：几个 fixture 不传 `thumbs`，`thumbSrc` 直接回 NAS URL，
天然绕开了这段。

修完之后真机上 `xl` 的代价（同一台 NAS，同一会话，解码后的大小）：

| 照片 | `m` | `xl` |
| --- | --- | --- |
| 3840×2561 | 54,920 B / 78 ms | 551,897 B / 102 ms |
| 3805×2538 | 49,749 B / 181 ms | 487,196 B / 82 ms |
| 1080×720 | 34,889 B / 63 ms | 137,922 B / 63 ms |

也就是说一张全屏图是 0.1–0.6 MB、**82–181 ms**。现在打开一张、左右切一张都走缓存：

```
[perf] viewer-xl 8ms cached=true index=0        ← 缓存命中（再看一次、或从相邻预取里拿）
[perf] viewer-xl 123ms cached=false index=1     ← 第一次看，现取
[perf] viewer-xl 156ms cached=false index=9
```

（上面三行来自打桩 NAS 的回归测试；`cached=true` 的判定是「30 ms 内就有」——命中缓存时不发请求，
只剩一帧。）真机上命中缓存的切换只多一次 object URL 查找，不受这张表的影响；没有命中的那一张也不是黑屏，
先画网格已有的 `m` 再换成 `xl`，角上写「大图载入中…」。

### 13.2 滚轮：一个 notch 从 48 pt 变成一行

平台那层没有问题：触摸板的 `PixelDelta` 直接当点用，鼠标的 `LineDelta` 乘 `wheelLineHeight`（Windows 上
一个 notch = 3 行）。问题在这个乘数没人给：默认 16 pt/行 → **48 pt/notch**。

200% 缩放下窗口是 430 pt 高，48 pt 只有 **11%** 屏；100% 下 700 pt 窗口也只有 7%。看起来就是「爬」。

`<Scroll>` 现在拿到的是算出来的行高（`src/timeline.ts` 的 `wheelLineHeight`）：

```
一行 = tile + 8
一个 notch = max(一行, 视口 / 3)
wheelLineHeight = 一个 notch / 3          （3 行 = 1 notch）
```

| 缩放 | 窗口高 | tile | 一行 | notch 位移 | 占屏 |
| --- | --- | --- | --- | --- | --- |
| 100% | 700 pt | 168 pt | 176 pt | **234 pt** | 33.4% |
| 200% | 430 pt | 100 pt | 108 pt | **144 pt** | 33.5% |

两种缩放下同一个 notch 覆盖的屏占比相差 0.3%，并且都至少是一整行图片——「一次 notch 约 1/3 屏、且按行推进」
就是这两条。没有加惯性/动画（`smoothWheel` 保持关闭，否则 `wheelLineHeight` 会被忽略）。

**没做到的验证**：这两个数字是平台文档的默认值（Windows notch = 3 行、默认 16 pt/行）加公式算出来的，
不是拿秒表在 100% / 200% 两个真实的缩放档上量的——这台机器只有一个缩放档，改系统缩放会动到用户的桌面。
`test/scroll.test.tsx` 把「同一 notch 的屏占比差 < 20%」「至少一行」当断言钉住。

### 13.3 断言

`test/lightbox-image.test.tsx` 4 条（打开即取 `xl` 且画出来、切一张时相邻已预取、连切 10 张每张都有内容、
`xl` 取不到时用网格的 `m` 顶上并标「大图载入中…」）；`test/scroll.test.tsx` 3 条（一行 / 一屏三分之一、
100% 与 200% 的屏占比、极小与极大窗口的边界）；`test/albums.test.tsx` 2 条；`test/facets-cache.test.tsx` 6 条；
`test/facets-panel.test.tsx` 2 条（`count_with_filter` 全部 500 时面板依然有数——只能来自磁盘；搜索、排序、
选中置顶与 chip 清除）。
`bash scripts/accept.sh` → `nsh check` 干净 + **154 tests: 154 passed 两遍** + junit。

**另一条没被自动化证明的**：灯箱的滚轮缩放、拖拽平移、双击回 1:1 用的是平台 `<Scroll zoomable>`，
测试环境没有滚轮/双击的注入接口，所以这三项只有代码与真窗口截图（照片确实画出来了），手势本身要手验。

## 十四、九条 UI 规范这一轮的验证

- 规格：`specs/synphoneo-ui.md`（九条，每条「现状 / 违反 / 改成 / 怎么验」）。
- 新增测试 12 条：`test/keyboard.test.tsx`（3：方向键+Enter+Esc 逐层；`/`、`Ctrl+K`、`?`；`+ − 0` 缩放）、
  `test/undo.test.tsx`（2：清筛选撤销、切账号撤销）、`test/jump.test.tsx`（3：月份跳转、标题语境、设置收纳）、
  `test/context.test.tsx`（4：view.json v2 还原、切视图保滚动、筛选先出结果后补总数、空搜索三段文案）。
  合计 **154**。
- 这一轮的真窗口截图由临时用例在 Windows 目标上拍：`nsh test test/_shots.test.tsx --target windows`
  （用例拍完即删，命令留档）。九张分别覆盖：网格与工具栏、筛选面板叠放、筛选后的标题、撤销提示、设置、
  命令面板、快捷键、灯箱信息、空态。那批图已删；现在的 README 截图由 `scripts/visual.sh` 重拍。
- 覆盖层 zIndex：工具栏区 30 → 面板 40 → 灯箱 50 → 命令/设置/帮助 60 → 提示条 70（截图 08 可见工具栏不再
  透过灯箱）。

## 十五、跳到两年前的一个月：分页是不是线性的（2026-12-10，真 NAS）

问题来自真机体验：「滚到一两年前，好久都不出照片」。先量，再改。

### 15.1 测法

打包后的 `dist/SynPhoNeo/SynPhoNeo.exe`，真实 NAS（`192.168.1.10:5000`，87,733 张，116 个月），
`view.json` 的 `itemIndex` 就是「跳过去」那条路径：恢复到一个很深的照片序号，应用会用同样的
`ensureItems` 去要那一页，不经过任何从顶部开始的遍历。每次启动读 `<dataDir>/perf.log`。

| 启动 | 目标 | 第一个请求 | 该页到达 | 同时发出的请求 |
| --- | --- | --- | --- | --- |
| 远（`itemIndex` 8034） | 2024-03，offset 7920，page 66 | 0 ms | **589 ms**（page 66） | page 0 / 66 / 67，间隔 <30 ms |
| 近（`itemIndex` 945） | 2026-07，offset 840，page 7 | 0 ms | **848 ms**（page 7） | page 0 / 7 / 8，间隔 <30 ms |

同一轮里另外两次采样（改代码之前）：page 66 = **1,485 ms**、page 67 = 1,282 ms、page 0 = 882 ms；
另一次 page 65（offset 7800）721 ms、page 0 515 ms。

### 15.2 结论：不是线性的

- **深处那一页不比近处慢**：page 66（offset 7920）589 ms，page 7（offset 840）848 ms，
  差的 259 ms 是 NAS 自己的抖动，不是「多翻了 65 页」。
- **没有排队**：page 0、目标页、目标页 +1 三个请求在 **30 ms 内**全部发出，日志里的
  `page-start` 时间戳几乎相同，`page-done` 各自回来。没有任何一页在等上一页。
- **时间花在 NAS 的单次请求上**：同一台机器 `curl` 一次 `Browse.Item count` 是 4.4 s（NAS 忙），
  正常时列表 0.4–1.5 s。JS 提交、渲染都不是瓶颈（`docs/perf.md` 第二、六节：一次 commit < 2 ms）。
- 真正让人「好久不出照片」的是**等到那一页才有格子**：改之前网格在该页到达前是空的。

### 15.3 改了什么

1. **打月份时就预取**：月份框里敲够 4 个字符、能解析出月份，就按它的 `offset` 先要那一页和下一页；
   Enter 只是把滚动落过去，不再从按下那一刻才开始等。
2. **滚动方向预取两屏**：`onScroll` 按方向要视口外两屏的页；页缓存保留，往回滚是命中。
3. **取消**：只取消离当前窗口 6 页以外的在飞请求，屏幕上的那几页不动。
4. **占位格**：页没到时格子先画出来（`tile-placeholder`），不是空面板。

### 15.4 打桩下的验证（`test/paging.test.tsx`）

打桩网络把列表请求按住 **1,500 ms**（模拟慢 NAS），在月份框里敲 `2023-03`：

- 请求在 **Enter 之前 1,520 ms** 就发出（`asks` 的时间戳），Enter 后同一 `offset` **不再发一次**；
- Enter 后 120 ms 时网格里已有格子（占位/加载/图，三者之和 > 0）；
- 页面晚到也不会退化成从顶部逐页翻：Enter 之后没有为跳转发出的 `offset 0` 请求。

### 15.5 打包界面的限制

这一轮 Leo 正在用这台机器，`SendKeys` 会打进他别的窗口，所以**没有**在打包 exe 里用键盘走一遍
月份框；上面的真机数字来自恢复同一 `itemIndex` 的路径，两者发的是同一组请求。打桩测试覆盖的是
「打字→预取→Enter」这一段的时序。离线提示条也在这一轮从工具栏行末挪到栏下独立一行：960 pt 宽时
`x=0, width=960`（中心 480），一行高 37 pt。
