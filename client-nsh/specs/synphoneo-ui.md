# SynPhoNeo 客户端 UI 规范（九条）与落实记录

范围：`client-nsh` 的时间线、相册、灯箱、筛选面板、工具栏。
每条写四段：**现状（改之前是什么）**、**违反了哪一条**、**改成什么样（文件/testID）**、**怎么验**。
截图在 `docs/screenshots/ui-*.png`，由 `nsh test test/_shots.test.tsx --target windows` 在真窗口里拍的
（该临时用例已删除，命令留在本文与 `docs/perf.md`）。

---

## 1. 自解释：控件不该需要学习

**现状**：顶部 6 个纯图标（密度三档、清缓存、刷新图标化前的按钮）只有 `accessibilityLabel`，对第一次用的人
等于没有说明；空态只有一行「没有符合条件的照片」或干脆一片空白（0 结果、相册为空、关键词无命中三种情况
共用一句话）；「大图载入中…」是唯一写清楚了的状态。

**违反**：控件含义靠猜；空态不解释原因与下一步。

**改成**：

- `src/icons.tsx` 的 `IconButton` 默认带 `tooltip`（`nsh/base` 的 `Tooltip`，鼠标悬停与键盘聚焦都会显
  「缩略图小 / 缩略图中 / 缩略图大 / 命令面板 (Ctrl+K) / 快捷键 ( ? ) / 设置」）；`tooltip={false}` 可关。
- 密度三档的 `label` 从「小/中/大」改成「缩略图小/中/大」——读屏与悬浮都说得清。
- 空态统一走 `src/notice.tsx` 的 `Notice`（标题 + 一个动作；只写用户能做什么，不写机制与局限）。
  2026-12-08：关键词无命中去掉了「搜索只看 NAS 给的文件名…」，只留下一次怎么走。四种说法：
  - 关键词无命中：「没有找到「xxx」」+ 清空所有条件；
  - 空文件夹：「这个文件夹是空的」+ 该文件夹名 + 看全部照片；
  - 筛选 0 结果：「没有符合条件的照片」+ 当前条件列表 + 清空；
  - 库为空：「这个库里还没有照片」+ 传照片的办法 + 刷新。
- 相册的错误/加载/空态也用 `Notice`（`album-error` / `album-loading` / `album-empty`，各有重试或刷新）。
- 灯箱底部：`+ − 缩放 · 0 复位 · I 信息 · Esc 退出`，缩放倍数以 `zoom-level`（`100%`）常显。

**怎么验**：`test/jump.test.tsx`「an empty search says what was searched…」断言标题、解释与动作三件俱在；
`test/context.test.tsx` 同上走 `empty-hint`/`empty-clear`；截图 `ui-09-empty.png`（空态）、
`ui-05-settings.png`（设置里的说明文字）、`ui-08-lightbox-info.png`（灯箱底栏与 100%）。
tooltip 本身进不了可访问性树，自动化只能验到按钮存在与它的 `label`，**视觉部分靠截图**。

## 2. 渐进式披露：默认只露主路径

**现状**：相机/镜头/类型面板一次摊开（虽 >8 折叠，但默认就是八项）；灯箱底部永远挂着 EXIF 全行与路径；
缓存清理按钮常驻工具栏；并发数、数据目录、日志路径在界面上没有归处。

**违反**：日常路径与「偶尔要用的东西」平铺在一起。

**改成**：

- 灯箱的 EXIF 收进「信息」（`info-toggle`，快捷键 `I`）：默认只显示「照片信息、路径与尺寸」一行提示，
  展开后才是 `exif-line`；`打开原图` 留在信息面板之外，任何时候一按就到。
- 新 `src/settings.tsx`：缩略图缓存（大小 + 清空，`setting-cache`）、每页张数/并发（`setting-page`）、
  数据目录（`setting-data`）、心跳日志（`setting-log`）、账号（`setting-account`）。
  工具栏原有 `cache-clear` 图标删除，改为 `settings-open` 进入。
- 面板本身仍是筛选的「披露层」：工具条只放一个「相机 / 镜头 / 类型」入口，选项在面板里，按张数降序、
  按品牌分组、超过 8 个折成「更多（+N）」，另有搜索框。

**怎么验**：`test/lightbox.test.tsx` 先断言 `exif-line` 不可见、按 `info-toggle` 后出现、按 `I` 再收起；
`test/jump.test.tsx`「设置 holds the cache, the paths and the account; the toolbar does not」断言
`cache-clear` 不在工具栏、设置里 `setting-page/data/log` 都在；`test/thumbs.test.tsx` 改为从设置清缓存。

## 3. 空间连续性：动作有来处与去处

**现状**：灯箱是整页黑幕直接出现，看不出从哪一格来；切「时间线/相册」时时间线整块卸载，回来滚动位置全丢；
打开筛选面板会把网格整体往下推一截。

**违反**：没有来处与去处，界面会「跳」。

**改成**：

- 灯箱从被按的那一格长出来：`viewerOrigin`（`src/library.tsx`）由该照片所在行、列、`scrollY`、拼图尺寸
  算出它在视口里的相对位置与缩放比，媒体容器用 `transform: translate(x,y) scale(s)` + `opacity 0.15`
  起步，`transitionProperty: "transform, opacity"`（180 ms）到全屏。关闭不重建网格，所以落回原位。
- 时间线与相册两块**都不卸载**，用 `display: "flex" | "none"` 切换：各自保留滚动位置（`test/context.test.tsx`
  验：滚 900 pt，切相册再切回，同一张照片的 `y` 不变）。
- 筛选面板（相机/镜头/类型、标签）改为绝对定位挂在筛选条下方（`top: barHeight()`，`zIndex: 40`）：
  开合不再挤压网格（截图 `ui-02-filter-panel.png` 可见网格没有位移）。
- 覆盖层 zIndex 明确分层：工具栏区 30 → 面板 40 → 灯箱 50 → 命令/设置/帮助 60 → 提示条 70；
  文件夹浮层 25（盖在网格上、在工具栏与筛选面板之下），它自己的点击背板 24。

**怎么验**：`test/context.test.tsx` 的滚动保持；`test/keyboard.test.tsx` 灯箱开合后网格仍在；截图对比
`ui-01-grid.png` 与 `ui-02-filter-panel.png`（网格第一行位置一致）。
灯箱的 180 ms 生长动画**没有自动化**：测试框架无法读中间帧，只能靠代码与截图。

## 4. 键盘优先与指令化

**现状**：只有灯箱的 ← → / Esc 和网格的滚轮；网格无法用键盘选中；没有命令面板；`?` 无意义。

**违反**：全流程必须用鼠标。

**改成**（`src/library.tsx` + `src/commands.tsx`）：

| 键 | 作用 |
|---|---|
| ← → ↑ ↓ | 网格里移动选中的照片（选中格有 2 pt accent 描边 `tile-focus-ring`），自动滚到可见 |
| Enter | 打开选中的照片 |
| Home / End | 第一张 / 最后一格 |
| PageUp / PageDown | 上/下翻一屏，保持列 |
| `/` | 聚焦搜索框（聚焦时输入框有强调色描边，`search-focus`） |
| Ctrl+K | 命令面板（`command-palette`）：跳月份、切视图、切密度、开相机/镜头筛选、清筛选、打开选中照片、重连 NAS、设置、快捷键；↑↓ 选、Enter 执行、Esc 关闭，也可输入过滤 |
| ? （Shift+/） | 快捷键清单（`help-sheet`，12 条全部列出） |
| ← → / + − / 0 / I / Esc | 灯箱：切换 / 缩放 / 复位 1:1 / 信息 / 退出 |
| Esc | 只退一层：命令面板 → 设置 → 帮助 → 灯箱 → 相册详情 → 筛选面板 |

**怎么验**：`test/keyboard.test.tsx` 三条：方向键移动 `tile-focus-ring`（按 x/y 变化断言）、Enter 打开灯箱、
Esc 逐层退出（灯箱 → 面板）；`/` 聚焦（`search-focus` 出现）、`Ctrl+K` 打开面板并输入「相册」+ Enter 切到相册视图、
`?` 打开清单并看到 `shortcut-Ctrl+K`；`+ − 0` 通过 `zoom-level` 的 `100% → 150% → 100%` 断言。

## 5. 乐观更新：先落定，再同步

**现状**：选完相机/镜头/类型后，网格要等 `count` + 月份桶返回（冷 NAS 7.5 s）才出现内容，期间旧内容还挂着；
密度、视图切换倒是立即的。

**违反**：写回类操作等网络。

**改成**：`reload()` 在筛选变化时立刻清空旧行、更新 chip 与标题，并**马上请求第一页**；第一页到达即用
`bucketsOfItems` 画出临时月份（`[perf] provisional`），`count` 与真实月份桶在后台补齐后替换，总数从
「120 / 120」跳到「120 / 240」。`firstLoadPending` 现在每次非关键词加载都置位，不再只在冷启动。

**怎么验**：`test/context.test.tsx`「a chosen camera shows at once; the count catches up behind it」把
`count`/月份桶人为拖 3 s，断言 1.5 s 内 chip 与标题（Canon EOS R6）已在，随后总数变成 `60 / 60 张`。

## 6. 撤销优于确认

**现状**：清空筛选直接生效、无提示；切换账号/退出立即销毁会话且不可回退；清缓存只有一行会消失的文字。

**违反**：有代价的动作只有「已发生」，没有「拿回来」。

**改成**（`src/notice.tsx` 的 `showToast` + `ToastHost`，5 s，`TOAST_MS`）：

- 清空筛选：`已清空筛选` + `撤销` → 原样恢复 filter、关键词、日期与文件夹并重新加载。
- 切换账号：`已退出登录 · 5 秒内可撤销` + `撤销` → 会话快照在内存里留着，撤销把它写回并重建客户端；
  为让撤销是真的，NAS 侧的 `logout` 推迟到提示条消失（5 s）才发。**没有任何「确定吗？」对话框。**
- 清缓存：字节删了就回不来，因此不假装可撤销：`已清空缩略图缓存（N 张）` + `再取一次`（重新入队可见图）。

**怎么验**：`test/undo.test.tsx` 两条（筛选撤销后 chip 与 `60 / 60 张` 回来；切账号后 `password-input` 出现，
按撤销回到 `photo-grid` 且表单消失）；`test/logout.test.tsx` 改为等待 5.6 s 后断言 logout 请求才发出。

## 7. 边缘状态的同等打磨

**现状**：空/加载/错误各写各的（有的红字、有的灰字、有的没有）；长文件名与长相册名直接顶满；断网只在工具栏
右侧冒一行红字，没有动作。

**违反**：同类状态长得不一样，且不能行动。

**改成**：

- 一个组件 `Notice`（`src/notice.tsx`）覆盖：库为空、筛选 0 结果、空文件夹、关键词无命中、相册空/加载失败、
  缩略图失败（灯箱内 `viewer-error` + `打开原图`）、离线（工具栏 `offline-banner` + `reconnect`）。
- 长名字：标题栏 `context-title`、灯箱 `viewer-label`、相册 `album-title`、设置值全部
  `numberOfLines: 1` + `textOverflow: "ellipsis-middle"`，并在外层 `View` 上挂 `Tooltip` 显示全名。
- 加载有骨架：网格未到的格子是 `tile-placeholder`/`tile-loading`，相册加载是 `Notice` 文案，不白屏。

**怎么验**：`test/context.test.tsx`（空搜索的三段文案 + 动作）、`test/jump.test.tsx`（设置的路径行）、
`test/lightbox-image.test.tsx`（`xl` 404 时回退 `m` 并标注）、截图 `ui-09-empty.png`。
长名字的 tooltip 与截断同样只能靠截图（`ui-03-context-title.png` 里标题是单行截断）。

## 8. 上下文感知：重启回到原处

**现状**：`view.json` 只有密度、筛选与顶部照片（version 1）；视图（时间线/相册）与筛选排序不记；断线只有
一句错误文字，恢复后回不到原位置。

**违反**：每次重启都在重新找位置。

**改成**：`src/remember.ts` 升到 **version 2**：

```jsonc
{
  "version": 2,
  "view": "timeline" | "albums",      // 新增：上次在哪一块中间区
  "facetSort": "count" | "name",      // 新增：筛选面板的排序
  "density": "small" | "medium" | "large",
  "filter": { "from"?, "to"?, "folderId"?, "folderName"?, "tagIds": [],
              "cameraId"?, "lensId"?, "itemType"?, "keyword": "" },
  "year": 2024, "month": 6, "itemIndex": 0
}
```

version 1 的文件仍然读得进来（缺的两个字段取默认 `timeline` / `count`），写出一律是 2。
启动时 `bootstrap()` 恢复视图与排序，相册视图会顺带拉相册列表；断线时工具栏显示 `offline-banner`
（「离线：<原因>」+ 重连），重连成功后仍在原来的位置（网格没有重建）。

**怎么验**：`test/context.test.tsx`「a version 2 view file comes back to the albums…」用 `FixtureRememberSort.tsx`
（种一份 v2 文件）断言启动就在相册视图，并且写回的 JSON 是 `version:2/view:albums/facetSort:name`；
`test/remember.test.tsx`、`test/folders.test.tsx`、`test/density.test.tsx` 的旧夹具仍是 **version 1**，
它们全绿即证明迁移没丢东西。

## 9. 意图驱动：按人想找的东西组织

**现状**：月份只能靠右侧年份轴拖；筛选后标题仍写「SynPhoNeo」，看不出当前是哪个子集；筛选项显示的是
相机/镜头/类型的原始名字，没有一句话的语境。

**违反**：界面按 API 字段说话。

**改成**：

- 工具栏 `month-jump`：输入 `2026-11` 或 `2026` 回车即跳到该月第一张（`src/jump.ts` 的 `parseMonth`），
  成功 `已跳到 2026 年 11 月`，没有这个月 `这里没有 1999 年 1 月 的照片`，格式不对
  `月份写成 2026-11 或 2026 就行`。
- 标题 `context-title` 用人的语言写当前子集：`全部照片 · 240 张`、`Canon EOS R6 · 60 张`、
  `Canon EOS R6 · RF 24-70mm · 照片 · 60 张`、`文件夹：/2026/家庭照片 · 12 张`、`“生日” · 8 张`。
- 命令面板里的每个月份命令带 `2024-06 · 60 张` 提示，输入 `2024-06` 也能直接命中。

**怎么验**：`test/jump.test.tsx` 三条（跳转成功/不存在/格式错；选相机后标题含 `Canon EOS R6` 与 `60 张`；
命令面板 `Ctrl+K` 里输入「相册」执行）。

### 9.1 地点与筛选是两层（2026-12-09）

**现状（改之前）**：地点（时间线/相册/文件夹）和筛选（相机/镜头/关键词/日期）挤在同一行、同一个层级，
于是「点了相册，出来的是时间线筛选后的照片」——一个设置干了两个活。

**改成**：

- 第一行 `place-bar` 只说「我在哪」：时间线 / 相册 / 文件夹，外加当前文件夹的 `folder-chip`。
- 第二行 `filter-bar` 只说「在这里怎么收窄」：相机 / 镜头 / 类型 / 标签 / 关键词 / 日期 / 清空，
  生效条件以 chip 列在它下面。
- 数据模型两个字段：`Place`（`timeline` | `folder(id, path)` | `albums(albumId?, name?)`，见
  `src/filter.ts`）与 `PhotoFilter`（只收窄）。`folder_filter` 是请求参数，由地点给出，不是 chip。
- `place.kind === "albums"` 时列表**只来自** `albumPage()`（标量 `album_id`），永不回落 `pages`；
  打开一个相册重取它的第一页（不沿用上次的快照）。
- 切地点：清滚动位置，**保留筛选**；标题写清语境（`相册：旅行 2026 · 199 张`、
  `文件夹：/2026/家庭照片 · 80 张`）。
- **相册里不提供筛选**：这台 DSM 做不到（`docs/api-probe.md` §15：带筛选时 `album_id` 被丢掉，
  回来的是整库）。相册界面**没有** `filter-bar`、没有 chip、没有占位，也不写一句说明——界面不自述
  局限，能力照实显示（2026-12-08 去掉原来那行「相册里不能筛选」）。返回时间线或文件夹，`filter-bar`
  原样回来，筛选状态不变。

**界面文案的规矩**：不写「不能…」「不支持…」「暂无接口」「无法…」这类解释局限的话。做不到的事就
  不显示那个控件；原因写进 `docs/api-probe.md` 与 specs，给开发看，不给用户看。

**怎么验**：`test/places.test.tsx` 两条（先相机再进相册：请求带标量 `album_id` 且不带筛选、张数是相册的
199、第 5 格开的是相册第 5 张、回时间线筛选还在；两行的先后与归属）、`test/album-viewer.test.tsx` 四条
（点哪张开哪张、相册内翻页）。

---

## 没做到的，以及为什么

1. **相册内的照片网格**：上一轮的「DSM 不给」判断是错的（参数拼写问题），已在 2026-12-08 补上：
   `Browse.Item list` 用**标量** `album_id`（`docs/api-probe.md` §14），相册点进去是真网格 + 灯箱。
2. **文件夹树的浮层方案已收下（2026-12-08）**：树是 `position: absolute` 的覆盖层（宽 224，`zIndex: 25`，
   背板 24），不再从网格里扣宽度，列数与每格位置完全不变（`test/folder-overlay.test.tsx` 断言开合前后
   `id:photo-grid` 与首两格的 `x/y/宽高` 全等）。它盖住网格左缘，这是接受的代价；背景用现有 `bg-background`
   加一圈 `border`，不新造色。开合：工具栏「文件夹」、`f` 键；收起：点背板/树外、`Esc`（优先于其它层，
   浮层在最上面）、选完文件夹自动收起。树不卸载，滚动位置与选中项都留着。
3. **tooltip、截断、180 ms 灯箱生长动画没有自动化断言**：测试框架读不到悬浮提示、中间帧与文本溢出；
   只有截图（`docs/screenshots/ui-*.png`）与代码可查。
4. **清缓存的「撤销」已是真撤销（2026-12-08）**：缓存目录先整体改名为同级临时目录（同盘，不复制），
   设置页大小立刻读 0，提示条只写「已清空缓存 · 撤销」；五秒内撤销则目录改回（`test/thumbcache.test.tsx`、
   `test/thumbs.test.tsx` 验：大小恢复、无重新请求、无占位图）。五秒后/提示条关掉/下次启动清理时真删；
   无法改名（无目录、跨盘、被占用）时退回「直接删 + 再取一次」，原因只进日志。临时目录、快照这类实现细节
   **不出现在界面文案里**。
5. **切账号撤销的代价**：为让撤销成立，NAS 侧 `logout` 推迟 5 s；`logout.test.tsx` 已按此更新。
   若更看重「立刻让 NAS 掉线」，这一处需要退回不可撤销。
