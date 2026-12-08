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
