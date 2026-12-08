# 与 Web 版的功能对齐

一行一个用户看得见的功能。状态只有四种：

- `已做并验证`：在**真 NAS** 上按验收标准走过一遍（2026-12-08 首次登录成功：登录、会话保持、首屏 120 张、
  总数四项已验证；时间线的数据面——`Browse.Timeline` 的月份分布和 offset 0 / 120 / 9,960 / 19,947 四页
  照片——当天也在真机上取过，但窗口里的 sticky 与拖动还没人工走过，所以那两行仍是 `已做未验证`）。
- `已做未验证`：代码在，验收标准能自动跑，但跑的是打桩的 NAS（`test/fixtures/`）。
- `未做`。
- `不打算做`（PRD §3「不做」里的）。

「验收标准」写得可以直接翻成测试；括号里是已经覆盖它的测试文件。

| 功能 | Web 版怎么做的 | 客户端状态 | 验收标准 |
| --- | --- | --- | --- |
| 登录（账号 + 密码） | `web/src/features/auth/LoginPage.tsx` → `gateway/src/routes/auth.ts` 的 `POST /api/login`，网关持有 sid | 已做并验证 | 输入密码点「登录」后出现网格；400 显示「账号或密码不对」、401「这个账号被停用了」、402「这个账号没有 Photos 权限」（`test/login.test.tsx`） |
| 两步验证码 | `web/src/features/auth/LoginForm.tsx`：登录 403 时在同一表单展开验证码框 | 已做未验证 | 403 或 406 后出现验证码框；404 显示「验证码不对」且码框仍在；输入正确码进入网格（`test/login.test.tsx`） |
| 会话失效后重登 | `web/src/features/auth/ReLoginDialog.tsx` + `sessionHint.ts`，119 时弹框让用户自己登 | 已做未验证 | 119 后出现密码框，且这次之前没有第二次 `SYNO.API.Auth` 请求（`test/session.test.tsx`） |
| 会话保持（重启免密码） | `gateway/src/sessions.ts` 加密落盘 + did cookie 30 天 | 已做并验证 | 已有会话快照时启动不请求 `SYNO.API.Auth`，直接进网格；sid 超 24h 丢弃、did 仍在 30 天内保留（`test/session.test.tsx`、`Auth.test.tsx`） |
| 时间线网格（分页） | `web/src/features/timeline/TimelineGrid.tsx` + `pageCache.ts`，200/页、只拉视口 ±1 屏 | 已做并验证 | 首屏 120 张并显示「120 / 20,000 张」；滚到列表 80% 后发一次 `offset=120` 的 list 请求，总数变 240（`test/browse.test.tsx`） |
| 按月分节 + sticky 月份条 | `web/src/features/timeline/monthHeader.ts` + `layout.ts` 的稀疏布局 | 已做未验证 | 向下滚过一个月边界时顶部月份文本改变；任一时刻屏幕上只有一个月份标题（列表里的表头只占空间、写字的是唯一的 sticky 覆盖层）；没有拍摄日期的照片排在最后的「未知日期」（`test/timeline.test.tsx`、`test/timeline-model.test.tsx`） |
| 右侧可拖时间轴 | `web/src/features/axis/AxisBar.tsx` + `axisModel.ts`，按张数比例映射 | 已做未验证 | 拖到 2023 松手后视口顶部落在 2023 第一张，误差 ≤1 行（244 pt）；某年 100 张、另一年 5,000 张时刻度长度比 ≈1:50（±10%）；拖动过程中不发 list 请求，松手才加载目标页（`test/timeline.test.tsx`、`test/timeline-model.test.tsx`） |
| 虚拟滚动（长列表只建可见行） | `web/src/features/timeline/pageCache.ts` + 视口 ±1 屏 | 已做未验证 | 20,067 张的分布滚到底再回顶不出现空白段、不跳位（`test/timeline.test.tsx`）；任意时刻只建视口 ±3 行的格子，不随总数增长 |
| 顶部视图切换（时间线 / 文件夹） | `web/src/app/TopBar.tsx` 的 `ViewSwitch` | 未做 | 点「文件夹」后网格换成文件夹网格，再点「时间线」回到原滚动位置 |
| 文件夹视图（左树 + 右网格） | `web/src/features/folders/FolderTree.tsx`、`FolderGrid.tsx`、`FolderView.tsx` | 未做 | 展开三层只发 3 次 `Browse.Folder list`（重复展开不再发）；切文件夹后首屏 120 张 ≤1.5s |
| 筛选（日期/相册/人物/相机/镜头/标签/评分/文件夹） | `web/src/features/filters/ChipBar.tsx`、`DimensionPopovers.tsx`、`conditions.ts` | 未做 | 选一个相机 chip 后总数等于该 chip 的 `item_count`；清空后回到 20,000；同一维度多选是 OR、跨维度是 AND |
| 关键词搜索 | `web/src/app/TopBar.tsx` 的 `KeywordBox`，走 `Search.Search` | 未做 | 输入关键词后只发 `SYNO.Foto.Search.Search`，其他 chip 置灰；清空后回到时间线 |
| 顶部「约 N 项」 | `web/src/app/TopBar.tsx` 的 `CountSlot` | 已做并验证 | 首屏加载后显示「120 / 20,000 张」；筛选后数字等于筛选条件下的 count（`test/browse.test.tsx`） |
| 灯箱：xl 大图 + 左右切 + Esc | `web/src/features/lightbox/Lightbox.tsx`，±2 预载 | 已做未验证 | 点开一张显示 `xl`；`→` 后标题变「2 / 120 · IMG_00002.jpg」，`←` 回到第一张，Esc 关闭且网格仍在（`test/browse.test.tsx`） |
| 灯箱 EXIF 一行 | `web/src/features/lightbox/exifLine.ts` + `gateway/src/routes/exif.ts` | 未做 | 打开后显示「时间 · 相机 · 镜头 · 光圈 · 快门 · ISO」；缺字段跳过且不出现占位符 |
| 灯箱「原图」 | `gateway/src/routes/media.ts` 的 `GET /api/original/:id` | 未做 | 点击后用系统浏览器打开原图 URL；RAW/HEIC 不试图在窗口内渲染 |
| 共享空间切换 | `web/src/app/TopBar.tsx` 的 `SpaceSwitch`，每个请求带空间前缀 | 未做 | 切到「共享」后所有 Photos 请求带 shared 标记；空共享空间显示空态而不是报错 |
| 网格密度切换 | `web/src/app/TopBar.tsx` 的 `DensitySwitch` | 未做 | 切换后一行格子数改变，重开应用仍是上次的密度 |
| 记住上次视图/位置/筛选 | `web/src/app/remember.ts` | 未做 | 关闭再打开回到上次视图与位置（±1 屏）、上次的筛选 chip 仍在 |
| 退出登录 | `web/src/app/TopBar.tsx` 的账号菜单 → `POST /api/logout` | 未做 | 退出后发一次 logout、会话文件被删除（再启动要输密码）、did 保留 |
| 缩略图缓存 | `gateway/src/routes/media.ts` 给缩略图加 `immutable` 头，浏览器自己缓存 | 未做 | 第二次启动的首屏缩略图网络请求数少于首屏格子数（其余从磁盘命中） |
| 视频 | `gateway/src/routes/media.ts` 的 `/api/video/:id` + 灯箱播放 | 未做 | 视频格显示帧图；点开后能播放、能暂停，Esc 关闭后播放停止 |
| 列表出错时的提示与重试 | `web/src/features/states/requestStates.ts` + `ui/Toast.tsx` | 已做未验证 | 列表返回 500 时显示错误文案，点「刷新」重新发 `offset=0` 的请求并清掉错误 |
| 任何写操作、手机端、多语言 | PRD §3「不做」 | 不打算做 | — |
