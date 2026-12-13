# 与 Web 版的功能对齐

一行一个用户看得见的功能。状态只有四种：

- `已做并验证`：在**真 NAS** 上按验收标准走过一遍（2026-12-08 首次登录成功：登录、会话保持、首屏 120 张、
  总数四项已验证；时间线的数据面——`Browse.Timeline` 的月份分布和 offset 0 / 120 / 9,960 / 19,947 四页
  照片——当天也在真机上取过，但窗口里的 sticky 与拖动还没人工走过，所以那两行仍是 `已做未验证`）。
  筛选与搜索的**参数与计数**也在真机上逐个复核过（`docs/api-probe.md`），但窗口里的筛选栏同样还没有人工点过，
  所以那几行也是 `已做未验证`。

「做不了」的维度不留在空白里，原因写在这里：

- **相册**：这台 DSM 的 `list_with_filter` / `count_with_filter` 静默忽略 `album_id`（传了仍返回 20,067），
  `Browse.Album list_item` 与 `Browse.NormalAlbum list_item` 都返回错误 103。没有可信的取法，也就不做界面——
  宁可说」不支持」，也不返回未过滤的全库。
- **评分**：`rating=[1..5]` 确实过滤（全库只有 5 张），但 `list` 返回的行里没有 `rating` 字段，无法满足
  「结果里每张都满足条件」的核对要求，所以这一轮不做。
- **人物**：维度存在（不存在的 id 会报 `120 person_policy`），但 `Browse.Person list` 返回空，本库没有人物数据。
- **客户端本地筛选**：不做。两万条全拉下来在客户端筛既慢又与 NAS 的 count / 分页对不上。
- `已做未验证`：代码在，验收标准能自动跑，但跑的是打桩的 NAS（`test/fixtures/`）。
- `未做`。
- `不打算做`（PRD §3「不做」里的）。

「验收标准」写得可以直接翻成测试；括号里是已经覆盖它的测试文件。

| 功能 | Web 版怎么做的 | 客户端状态 | 验收标准 |
| --- | --- | --- | --- |
| 登录（账号 + 密码） | `web/src/features/auth/LoginPage.tsx` → `gateway/src/routes/auth.ts` 的 `POST /api/login`，网关持有 sid | 已做并验证 | 输入密码点「登录」后出现网格；400 显示「账号或密码不对」、401「这个账号被停用了」、402「这个账号没有 Photos 权限」（`test/login.test.tsx`） |
| 两步验证码 | `web/src/features/auth/LoginForm.tsx`：登录 403 时在同一表单展开验证码框 | 已做未验证 | 403 或 406 后出现验证码框；404 显示「验证码不对」且码框仍在；输入正确码进入网格（`test/login.test.tsx`） |
| 会话失效后重登 | `web/src/features/auth/ReLoginDialog.tsx` + `sessionHint.ts`，119 时弹框让用户自己登 | 已做未验证 | 119 后先用密钥库里的密码静默重登一次（`[perf] relogin`、没有第二个密码框、网格与已缓存缩略图不动）；失败才出底部非模态提示条，点「重新登录」展开预填表单；失败后不再发探测（`test/relogin.test.tsx`） |
| 密码存系统密钥库 | Web 版没有（会话在网关，浏览器不存密码） | 已做并验证 | Windows 真实 Credential Manager 写入/读回/删除三条证据 + 两个目录明文扫描 0 命中（`docs/credentials.md`）；密钥库不可用时退回输密码并说明原因（`test/credentials.test.tsx`） |
| 保活节奏 | Web 版无（网关只管会话） | 已做未验证 | 5→10→20→40 分钟阶梯、失效回退一级并写 `keepAliveMinutes`、网络 1→2→5→15 退避、睡醒只补探一次（`test/keepalive.test.tsx`、`test/relogin.test.tsx`）；真 NAS 上的回收点仍未观察 |
| 会话保持（重启免密码） | `gateway/src/sessions.ts` 加密落盘 + did cookie 30 天 | 已做并验证 | 已有会话快照时启动不请求 `SYNO.API.Auth`，直接进网格；sid 超 24h 丢弃、did 仍在 30 天内保留（`test/session.test.tsx`、`Auth.test.tsx`） |
| 时间线网格（分页） | `web/src/features/timeline/TimelineGrid.tsx` + `pageCache.ts`，200/页、只拉视口 ±1 屏 | 已做并验证 | 首屏 120 张并显示「120 / 20,000 张」；滚到列表 80% 后发一次 `offset=120` 的 list 请求，总数变 240（`test/browse.test.tsx`） |
| 按月分节 + sticky 月份条 | `web/src/features/timeline/monthHeader.ts` + `layout.ts` 的稀疏布局 | 已做未验证 | 向下滚过一个月边界时顶部月份文本改变；任一时刻屏幕上只有一个月份标题（列表里的表头只占空间、写字的是唯一的 sticky 覆盖层）；没有拍摄日期的照片排在最后的「未知日期」（`test/timeline.test.tsx`、`test/timeline-model.test.tsx`） |
| 右侧可拖时间轴 | `web/src/features/axis/AxisBar.tsx` + `axisModel.ts`，按张数比例映射 | 已做未验证 | 拖到 2023 松手后视口顶部落在 2023 第一张，误差 ≤1 行（244 pt）；某年 100 张、另一年 5,000 张时刻度长度比 ≈1:50（±10%）；拖动过程中不发 list 请求，松手才加载目标页（`test/timeline.test.tsx`、`test/timeline-model.test.tsx`） |
| 虚拟滚动（长列表只建可见行） | `web/src/features/timeline/pageCache.ts` + 视口 ±1 屏 | 已做未验证 | 20,067 张的分布滚到底再回顶不出现空白段、不跳位（`test/timeline.test.tsx`）；任意时刻只建视口 ±3 行的格子，不随总数增长 |
| 顶部视图切换（时间线 / 文件夹） | `web/src/app/TopBar.tsx` 的 `ViewSwitch` | 已做并验证 | 顶栏「文件夹」在网格左侧打开文件夹树，再点一次收起；网格、月份条、右侧时间轴都还是时间线，只是被选中的文件夹过滤了（`test/folders.test.tsx`） |
| 文件夹视图（左树 + 右网格） | `web/src/features/folders/FolderTree.tsx`、`FolderGrid.tsx`、`FolderView.tsx` | 已做并验证 | 树是懒加载的：一次只拉一层（`Browse.Folder list id=<父>`），重复展开不再发；每层 3 个并发地请求 `count_with_filter`，节点右边就是选中它之后的总数（真机 `/2017`=300、`/2017/01`=28，见 `docs/api-probe.md` §9）；默认只展开第一个有照片的顶层目录；照片数为 0 的节点置灰、写「空文件夹」，点开是「空文件夹」不是空白网格；`Browse.Folder` 报错时树里写明原因，网格照常可用（`test/folders.test.tsx`） |
| 筛选：日期区间 | `web/src/features/filters/DimensionPopovers.tsx` 的日期面板，`officialFilter.ts` 编成 `time=[{start_time,end_time}]` | 已做未验证 | 填 2023-04-01…2023-04-30 后总数变成 322（真机 count 同条件）；月份条只剩 2023 年 4 月、时间轴只剩 2023；清空回到 20,067（`test/filter.test.tsx`、`test/filter-model.test.tsx`） |
| 筛选：文件夹（递归） | `ChipBar.tsx` 的文件夹 chip，`folder_filter=[id]` | 已做并验证 | 选 `/2017` 后总数 = 300（真机同值，2026-12-08 复测仍是 300），列表请求带 `folder_filter`；树里点选即可叠加日期/标签；子文件夹里的照片也算在内（`test/filter.test.tsx`） |
| 筛选：标签 | `ChipBar.tsx` 的标签 chip，`general_tag=[id]` | 已做未验证 | 选一个标签后总数变成带该标签的张数，请求带 `general_tag`；本 NAS 没有标签数据，所以这一条只在打桩数据上验证（`test/filter.test.tsx`） |
| 筛选：相册 | `ChipBar.tsx` 的相册 chip，`album_id=[id]` | 不做（原因见下） | — |
| 筛选：相机 | `ChipBar.tsx` 的相机下拉，`Search.Filter list` 的 `camera` facet + `camera=[id]` | 已做并验证 | 下拉里每台相机后面是它的张数（真机 Canon EOS R6 4,057、X-T5 4,046、ILCE-7M4 3,926、NIKON D5500 4,011、Pixel 5 3,964，相加 20,004 = 照片总数）；选中后网格、月份条、时间轴一起重算，顶栏出现「相机：…」可单独清除；真机复测 `cameraId=180` → count 4,057（`test/facets.test.tsx`；数字见 `docs/api-probe.md` §10） |
| 筛选：镜头（按相机联动） | 同上，`lens` facet；带 `camera` 再问一次由 NAS 收窄 | 已做并验证 | 选项是镜头的张数；选了相机后再打开镜头下拉，只剩这台相机用过的镜头——真机 `camera=180` 时 `lens` 只有 RF 24-70mm（4 个 → 1 个），本库的 Pixel 5 一个镜头都没有、下拉里写明「这台相机没有镜头信息」；联动靠服务端，不是客户端猜（`test/facets.test.tsx`） |
| 筛选：类型（照片 / 视频） | `item_type` facet + `item_type=[id]` | 已做并验证 | 只有两档：照片 20,004、视频 63（`[2]`/`[3]` 都是 0，没有连拍分档）；选中后 total 真的变，真机只选视频 → 63（`test/facets.test.tsx`） |
| 筛选：评分 | `rating=[1..5]` | 不做（响应无评分字段，无法核对结果） | 再确认一次：`rating=[1,2,3,4,5]` 返回 5 行，但每行都没有 `rating` 字段，`additional` 也不收 `rating`（报 120）。过滤成立但结果无法逐张核对，所以不做界面（见 `docs/api-probe.md` §10） |
| 筛选：人物 | `person=[id]` | 不做（本库没有人物数据） | `Browse.Person list` 返回空数组，`person=[假 id]` 报 `120 person_policy`；没有可选项可做（见 `docs/api-probe.md` 第 2 节） |
| 关键词搜索 | `web/src/app/TopBar.tsx` 的 `KeywordBox`，走 `Search.Search`（D3：独占，丢掉其他条件） | 已做未验证 | 输入即显示「搜索中…」，结果只发 `SYNO.Foto.Search.Search` 的 `count_item` / `list_item`；结果没有月份，时间轴隐藏；清空回到原时间线（`test/filter.test.tsx`） |
| 顶部「约 N 项」 | `web/src/app/TopBar.tsx` 的 `CountSlot` | 已做并验证 | 首屏加载后显示「120 / 20,000 张」；筛选后数字等于筛选条件下的 count（`test/browse.test.tsx`） |
| 灯箱：xl 大图 + 左右切 + Esc | `web/src/features/lightbox/Lightbox.tsx`，±2 预载 | 已做未验证 | 点开一张显示 `xl`；`→` 后标题变「2 / 120 · IMG_00002.jpg」，`←` 回到第一张，Esc 关闭且网格仍在（`test/browse.test.tsx`） |
| 灯箱 EXIF 一行 | `web/src/features/lightbox/exifLine.ts` + `gateway/src/routes/exif.ts` | 已做未验证 | 打开后底部一行显示「相机 · 镜头 · 光圈 · 快门 · ISO · 尺寸」，取到什么显示什么（本 NAS 的 `get_exif` 只有厂商/机型/镜头，真机取到的就是 `X-T5 · XF 23mm`）；缺的字段跳过、不出占位符；EXIF 取不到不影响看图（`test/lightbox.test.tsx`） |
| 灯箱「原图」 | `gateway/src/routes/media.ts` 的 `GET /api/original/:id` | 已做未验证 | 「打开原图」用系统默认程序打开 `SYNO.Foto.Download download` + `unit_id=[…]` 的链接（真机返回 `image/jpeg`）；系统没有能打开它的程序时底部显示「打不开原图：…」，不静默（`test/lightbox.test.tsx`） |
| 共享空间切换 | `web/src/app/TopBar.tsx` 的 `SpaceSwitch`，每个请求带空间前缀 | 不做（DSM 无对应接口） | 探测过：`Browse.Item count/list` 加 `space=shared`、`shared=1`、`space=1` 都仍返回 20,067（参数被静默忽略）；共享空间在 DSM 里是另一套接口（`SYNO.FotoTeam.*`，`gateway/src/routes/shared.ts` 的 `apiFor`），本机 `SYNO.FotoTeam.Browse.Item count` → **801**，账号没有共享空间权限。没有可信的单参数切换，因此不做界面（见 `docs/api-probe.md` 第 6 节） |
| 网格密度切换 | `web/src/app/TopBar.tsx` 的 `DensitySwitch` | 已做未验证 | 顶栏「小 / 中 / 大」三档改变一行格子数与格子大小（120 / 168 / 240 pt 目标宽）；切换后原来最上面那张仍在第一行（误差 ≤1 行），不改筛选、不回顶（`test/density.test.tsx`） |
| 记住上次视图/位置/筛选 | `web/src/app/remember.ts` | 已做未验证 | 关掉再开回到上次的密度、筛选条件与「最上面那张」（哪个月、第几张），存在 `%APPDATA%\io.github.lsj5031.synphoneo\view.json`（与会话同目录，不进 `nas.config.json`）；筛选后照片已被删（total 变小）时仍恢复筛选，并回到该月第一张，不白屏（`test/remember.test.tsx`） |
| 切换账号 | `web/src/app/TopBar.tsx` 的账号菜单 → `POST /api/logout` | 已做未验证 | 顶栏右上角「切换账号」发一次 `SYNO.API.Auth logout`、删掉会话文件（sid 与 did 一起没了）、清 `months.json` 与 `view.json`，回到可编辑的地址 + 账号 + 密码表单（预填旧值）；此后不再发任何 Photos 请求，带空 sid 的请求被 NAS 答 119（测试里 `requireSid` 打桩，`test/logout.test.tsx`）；换账号后 identity 换新、旧缩略图缓存丢弃、新账号数据重新拉取（`test/switch.test.tsx`） |
| 缩略图缓存 | `gateway/src/routes/media.ts` 给缩略图加 `immutable` 头，浏览器自己缓存 | 已做未验证 | 键 = `unit_id` + 尺寸 + `cache_key`（真机字段名已核对），存 `%APPDATA%\io.github.lsj5031.synphoneo\cache\`，两级子目录分片；临时文件 + rename 原子写入，截断的 JPEG 丢弃重下；上限默认 2 GB（`nas.config.json` `cacheBytes`），按最近访问淘汰且不淘汰屏幕那一屏；同一账号重新登录不清它，换账号时清空，顶栏「清缓存」也可主动清；第二次启动缩略图请求为 **0**、滚过 200 张再回来请求数不变、命中时不闪占位（`test/thumbcache.test.tsx`、`test/thumbs.test.tsx`；真机冷/热数字见 `docs/perf.md` 第九节） |
| 冷启动首屏 | `web/src/features/timeline/TimelineGrid.tsx` 的「先分页、后月份」加载 | 已做并验证 | 首屏不再等 `Browse.Timeline`：第一页 120 张先到就按临时月份画出来（月份条、时间轴、格子可用），真实月份到达后替换并把顶部那张锚回第一行、不跳位；真机冷启动（缓存清空）首张 7,991 → **807 ms**，热启动 1,081 → 837 ms（`test/firstpaint.test.tsx`；数字见 `docs/perf.md` 第十节） |
| 缩略图并发与可见优先 | `web/src/features/timeline/pageCache.ts` 的浏览器并发（6/域） | 已做并验证 | 并发上限 **8**（真机 42 张：1 并发 1.94 s、4 → 0.89 s、8 → 0.91 s、16 → 1.03 s 且单张中位翻倍）；视口内先发、±1 屏预取后排；快速滚过 210 张时队列峰值 ≤60、取消的预取不再发（`test/thumbs.test.tsx`、`test/thumbcache.test.tsx`） |
| 视频 | 网格封面 + 灯箱里的 NSH `Video`（系统 AVPlayer/MediaPlayer），原件走 `SYNO.Foto.Download` 的 Range 流；`onError` 时退回封面 + 「用系统播放器打开」 | 已做未验证 | 视频格右上角有 `video_meta.duration` 的时长角标（10 s 显示 `0:10`），照片格没有；点开是平台自己的播放器（`paused` 起步，没有自动播放），下面一行有播放/暂停、进度条（`0:07 / 0:10`）、±10 秒、静音；`onError` 时显示封面 + 「用系统播放器打开」，那个按钮走 `openUrl`（外开、不下载）；只选视频时网格是那 63 个，`item_type=[1]`（`test/video.test.tsx`；字段与流见 `docs/api-probe.md` §11）。真机上只核对了 63 与 Range 206，窗口里的播放没人工看过，所以是未验证 |
| 列表出错时的提示与重试 | `web/src/features/states/requestStates.ts` + `ui/Toast.tsx` | 已做未验证 | 列表返回 500 时显示错误文案，点「刷新」重新发 `offset=0` 的请求并清掉错误 |
| 任何写操作、手机端、多语言 | PRD §3「不做」 | 不打算做 | — |
