# 性能基线

来源要说清：下面前两张表都是**打桩数据**（`test/fixtures/`，本机回环，零网络延迟），
只有表里标了「真 NAS」的那几行是真机数字。重新生成：

```bash
cd client-nsh
nsh test test/browse.test.tsx --trace      # 无头，数字是 JS commit / 首帧
nsh test test/shots.test.tsx --target windows --fps   # 真实 Windows 窗口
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

`nsh test test/shots.test.tsx --target windows` 时应用自己的 `[perf]` 日志：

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

## 八、密度、记住视图、退出与 EXIF（2026-12-08）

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
- **记住视图**每 400 ms 最多写一次 `view.json`（一个几百字节的 JSON），滚动一屏只写一次，
  退出登录不清它（那是「这台机器上次看到哪」，不是会话）。
- **退出登录**只发一次 `SYNO.API.Auth logout`，随后删会话文件、丢弃客户端 sid；
  之后不再有 Photos 请求（打桩用 `requireSid` 保证：带空 sid 的请求会被答 119）。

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
