# SynPhoNeo：Synology Photos 只读高速浏览前端 PRD

版本： v0.2（2026-09-07）
定位： 不替换 Synology Photos。只做「看图快、筛选快」的 Web。存储、索引、备份、人脸、共享仍走官方套件。v0.1 只读。

---

## 0. 给实现者的说明

这份文档是交付目标，不是讨论稿。按下面的规则读：

- **MUST**：必须做到，验收会查。**SHOULD**：默认这么做，要改先写理由。**MAY**：可选。
- 每个功能有 DoD（完成定义）。DoD 没过，功能不算完成。
- 所有官方 API 名、参数名以 `API_MAP.md`（M0 产出）为准。文档与实机不符时，改 API_MAP 和网关映射层，不改前端 DTO。
- 拿不准的事，先查 §13 决策记录，再查 API_MAP，还没答案就停下来问。不要猜着做，不要「先这样后面再改」。
- 性能不是优化项，是功能。§1.1 的预算超了就是 bug，和功能缺失同级。
- 出现「官方 API 做不到」的情况：隐藏对应界面，在 §13 记一条决策。不造假数据，不自建索引。

### 术语表

| 本文用词 | Synology 用词 | 说明 |
|---|---|---|
| 项 / Asset | item / unit | 一张照片或一个视频 |
| 个人空间 | Personal Space，`SYNO.Foto.*` | P0 |
| 共享空间 | Shared Space，`SYNO.FotoTeam.*` | P1，API 只是前缀不同 |
| 人物 | person | 官方人脸分组 |
| 相册 | album（normal / condition） | condition 即智能相册 |
| 标签 | general_tag | |
| 拍摄时间 | `time` / takentime | 秒；时区坑见 §8.4 |
| 缩略图档 | `sm` / `m` / `xl` | 短边 240 / 320 / 1280 |
| 桶 | timeline section | 某年某月有多少项 |
| facet | `Search.Filter list` 的返回 | 可筛的枚举值和 id |

---

## 1. 背景与目标

官方 Web 大库滚动卡、灯箱越用越钝、筛选响应慢。用户不愿迁库、不愿换 Immich。

### 1.1 成功标准（可测量）

测试条件（所有指标都在这个条件下测，写进验收报告）：

- 库 ≥ 20,000 项，官方缩略图已生成完毕
- 局域网有线千兆；Chrome 最新版；1920×1080；网格默认密度
- 网关已启动且已登录（热网关）；浏览器缓存清空（冷浏览器）
- NAS 型号、Photos 版本写进报告

| 指标 | 目标 | 怎么测 |
|---|---|---|
| 时间线首屏 | 点击「时间线」到首屏全部格子出图 ≤ 1.5s | DevTools Network，最后一张可视缩略图完成时间 |
| 连续滚动 | 匀速滚 2 分钟 + 快速拖轴 10 次，无 > 100ms 的 long task，掉帧 < 5% | DevTools Performance 录制 |
| 内存 | 上述 2 分钟后 JS heap 比开始增长 ≤ 50MB；灯箱切 30 张关闭后回到 ±10MB | DevTools Memory，手动 GC 后取值 |
| 筛选响应 | 改任一条件到首屏出图 ≤ 2s | 同首屏 |
| 时间轴跳转 | 松手到目标年份首屏出图 ≤ 1.5s，期间网格不出现空白闪屏 | 录屏 |
| NAS 压力 | 网关到 NAS 的缩略图并发 ≤ 8，列表类并发 ≤ 2 | 网关日志 |
| 首包 | JS + CSS gzip < 300KB | 构建产物 |

不写入用户照片库：任何写方法（delete / move / set / add_tag / create ...）不在网关白名单里，调用即 403。

### 1.2 非目标

上传、删除、移动、共享、人脸训练、视频剪辑、替代手机 App、公网加固、多语言、移动端布局。

---

## 2. 用户与场景

主用户： 已有 Synology Photos 的个人 / 家庭管理员，桌面 Chrome。

1. 按时间线往回翻，拖右侧时间轴跳到某年某月
2. 进某个文件夹看一批图
3. 按人、相册、相机、镜头、标签、评分、日期范围收窄后再翻
4. 点开大图左右切，看完 Esc

管理操作回官方 Photos。

---

## 3. 范围

### P0

- 登录（账号 + 密码 + OTP），网关持有 sid
- 个人空间时间线网格：虚拟滚动、按月分节、sticky 月份条
- 右侧可拖时间轴：年刻度、拖动跟手、松手落位
- 文件夹浏览：左树 + 右网格
- 筛选：日期范围、相册、人物、相机、镜头、标签、评分、文件夹、关键词（§5.5）
- 灯箱：xl 大图、左右切、±2 预载、一行 EXIF
- 缩略图 HTTP 缓存（网关设 immutable）
- 深色界面（唯一主题）
- Docker 部署，局域网 HTTP/HTTPS

### P1

- 共享空间只读（网关切 API 前缀）
- 视频：缩略图 + 官方 Streaming 播放
- 记住上次视图、位置、筛选
- 时间轴月刻度 + 密度条
- 焦距、光圈、快门、ISO 区间
- 「未识别人脸」「未知相机」
- 网格键盘导航
- Service Worker 缓存缩略图

### 不做（v0.1）

- 任何写操作
- QuickConnect、公网
- 自建 AI、自建索引、自扫 EXIF
- 手机 App、多语言
- 网格多选：没有批量操作，选中没有意义
- 瀑布流 / 变高布局（原因见 §6.1）

---

## 4. 信息架构

```
登录页
└ 主界面
    ├ 顶栏：视图切换（时间线 | 文件夹）· 筛选芯片条 · 关键词框 · 「约 N 项」· 清空
    ├ 左栏：仅文件夹视图显示；文件夹树；240px，可收起
    ├ 主区：网格（唯一主视图）
    └ 右轴：时间轴；56px 收起 / 84px 展开（独占一列）
灯箱（覆盖层）
```

没有仪表盘、没有资讯流、没有设置页（配置全在网关环境变量）。

---

## 5. 功能说明

### 5.1 登录与会话

架构固定为 §8 的网关方案。浏览器只拿网关自己的会话 cookie，永远看不到 NAS 的 sid。

流程：

1. 登录页字段：账号、密码、OTP（默认折叠，收到 403 后展开）、「记住此设备」勾选。页面显示当前 NAS 地址供确认，不可编辑。
2. 网关调 `SYNO.API.Auth login`，带 `otp_code`、`enable_device_token=yes`、`device_name=SynPhoNeo`、`device_id`（若有）。version 用 `SYNO.API.Info` 查到的最高版本。
3. 成功后网关在内存里存 `gatewaySession → { sid, did }`。「记住此设备」勾选时把 `did` 写进 HttpOnly cookie（30 天），下次登录只要账号密码不要 OTP。
4. 密码不落盘、不进日志，处理完登录请求即丢弃。

会话过期：

- 网关收到官方错误码 119（sid 失效）时给前端返回 401。
- 前端弹内嵌登录框，不跳页、不丢滚动位置和筛选。重登成功后重发失败的那个请求。
- **不做静默重登**：那要求网关持有密码，不值。DSM 的 sid 只要持续使用就长期有效。

错误文案（MUST 映射，不许出现「未知错误」）：

| 情况 | 文案 |
|---|---|
| Auth 400 | 账号或密码不对 |
| Auth 401 | 这个账号被停用了 |
| Auth 402 | 这个账号没有 Photos 权限 |
| Auth 403 | 需要两步验证码（展开 OTP 框） |
| Auth 404 | 验证码不对 |
| Auth 406 | 这个账号强制两步验证，请填验证码 |
| Auth 407 | 这个 IP 被 NAS 封了，去 DSM 控制面板解封 |
| 网关连不上 NAS | 连不上 NAS（地址:端口），检查网关配置 |

DoD：错账号、错 OTP、无权限、断 NAS 四种情况各出对应文案；在 DSM 里注销该会话后，下一次操作弹内嵌登录框，重登后回到原位置。

### 5.2 时间线（核心视图）

数据模型：**稀疏虚拟列表**。结果集总数和每月张数一开始就知道，项按需分页拉。这是整个产品跟不跟手的关键，MUST 按此实现。

加载顺序：

1. 拉桶：`Browse.Timeline get`（带当前筛选参数）→ `[{ year, month, count }]`，倒序。已知目标页可与桶并行请求（新筛选为第 0 页，恢复位置为目标页），仍遵守全局列表并发 2；桶到达并校验布局后再挂载项。
2. 由桶算布局（§6.2 算法）：每月一节，节头 28px + `ceil(count / cols)` 行。总高度立即确定，滚动条和时间轴立即可用，网格立即渲染占位格。
3. 视口对应的全局 offset 区间 → 需要哪几页（每页 200 项）→ `Browse.Item list_with_filter offset=页×200 limit=200 sort_by="takentime" sort_direction="desc" additional=["thumbnail","resolution","orientation"]`。
4. 页缓存 `Map<pageIndex, Asset[]>`。只拉视口 ±1 屏内缺的页。同一页同时只允许一个在途请求。
5. 项与桶的对应：第 k 个月的项占全局 offset `[prefix(k), prefix(k) + count(k))`。这依赖列表和桶用同一套排序和筛选参数，MUST 保证两者一致。

一致性：

- 筛选变更时重拉桶。
- 仅活动且可见的视图定时检查桶；前台恢复或视图激活时按 60s 新鲜度刷新。总数或月份分布改变就清页缓存。隐藏视图保留位置和已加载页，不争抢网络。
- 某页返回条数少于预期（库中途变了），重拉桶再重拉该页。

分组：只按月分节（从桶来，不依赖项数据）。不按日分组。

DoD：2 万项库，首屏 ≤ 1.5s；滚 2 分钟无 long task > 100ms；heap 增长 ≤ 50MB。

### 5.3 时间轴（右侧）

轴是一个「懂年份的滚动条」。轴坐标按**张数比例**映射到网格总高度，不按时间比例（否则一年 3 张和一年 8000 张的年份一样高）。

MUST：

- 年标签放在该年首项对应的高度；相邻标签间距 < 14px 时省略后者
- 拖动中直接设 `scrollTop = 比例 × 总高度`，网格实时跟着走。因为总高度已知，跟着走只是移动占位格，**不发请求**
- 拖动中轴旁浮一个标签显示当前年月
- 拖轴期间不发列表请求；释放后约 100ms 拉齐整个落点视口缺失的页（跨页时允许多页），可见页优先，随后才预取。请求数受实际可见页范围和列表并发 2 约束。
- 点击轴上某处等于跳到该处
- 当前视口对应的年份在轴上高亮
- 有筛选时轴用筛选后的桶重画

P1：月刻度（hover 展开）、每年一条密度小条（宽度 ∝ 张数）。

降级（唯一允许的备选）：M0 若测出 `offset=20000` 的列表请求 > 1s，改为「按月定位」：目标月已知，请求加 `time=[{ start_time, end_time }]` 限定该月，offset 只在月内计数。桶算法不变，只是请求参数不同。不要发明第三种方案。

DoD：拖到 2018 松手，≤ 1.5s 内 2018 首屏出图，中途占位格一直在，没有空白闪屏。

### 5.4 文件夹

- 左树：`Browse.Folder list id=父id`，展开时才拉子节点，已拉的缓存。
- 右网格：`Browse.Item list folder_id=… sort_by="takentime"`，总数 `Browse.Item count folder_id=…`。复用 §5.2 稀疏列表，单节、无月分节。
- 「含下级」开关：M0 确认 `folder_filter` 是否递归。不递归就不做，v0.1 界面不出现。
- 空目录：网格中央一行「这个文件夹没有照片」。

DoD：树展开 3 层不重复请求；切文件夹首屏 ≤ 1.5s。

### 5.5 筛选

原则：所有筛选值来自 `SYNO.Foto.Search.Filter list` 的 facet，前端只组合 id。某类 facet 这台 DSM 拿不到 → 隐藏该维度。

条件间 AND；同一维度多选 OR。

| 维度 | 交互 | facet 键 | `list_with_filter` 参数 | 备注 |
|---|---|---|---|---|
| 日期范围 | 日历起止 / 拖轴 | `time` | `time=[{start_time,end_time}]` | 时间戳见 §8.4 |
| 相册 | 可搜多选 | 无，用 `Browse.Album list` | `album_id`（M0 #4） | 行显示封面 |
| 人物 | 可搜多选 | `person` | `person=[id]` | facet 有 `item_count`，显示张数 |
| 相机 | 可搜多选 | `camera` | `camera=[id]` | facet 无计数，不显示张数 |
| 镜头 | 可搜多选 | `lens` | `lens=[id]` | 同上 |
| 标签 | 可搜多选 | `general_tag` | `general_tag=[id]` | |
| 评分 | 多选 1~5 | 无 | `rating=[n]` | 「未评分」能否表达见 M0 #2 |
| 文件夹 | 单选 | `folder_filter` | `folder_filter=[id]` | |
| 关键词 | 单框 | 无 | 走 `Search.Search list_item` | 见下 |
| 类型 | 照片 / 视频 | `item_type` | `item_type=[0/1]` | P1 |

关键词是独立接口。**P0 不与其他条件组合**：输入关键词后其他芯片置灰，提示一句「关键词搜索暂不能叠加其他条件」。M0 #7 若测出 `Search.Search` 接受 `person` 等参数则解除限制。不做客户端二次过滤。

「约 N 项」：`Browse.Item count_with_filter` 同参数；关键词模式用 `Search.Search count_item`。拿不到就不显示。

条件变化：abort 所有在途请求，切换到对应结果集，滚到顶。允许同一视图/会话/空间内最多 3 个最近查询快照（桶和页作为整体），从原查询开始最多复用 30s；复用不续期，过期或不完整/失败的快照重拉。当前结果和历史共用 40 页上限，优先淘汰最旧历史。会话失效/重登录/账号或空间变化、显式重试和桶分布变化清历史；不持久化。命中新鲜快照时仅补缺页，不重复请求已有桶/页。

facet 缓存：网关 10 分钟；前端会话内缓存，打开弹层不重拉。

DoD：§11 用例 7~11。

### 5.6 灯箱

- 打开：先显示当前格已加载的 `sm`，再换 `xl`（短边 1280）。不请求原图。
- 「原图」是右下角一个链接，走 `SYNO.Foto.Download`，新标签页打开。RAW / HEIC 浏览器渲染不了，`xl` 是唯一能显示的档。
- 预载 ±2 张 `xl`。关闭时把所有 `<img src>` 置空并取消预载。
- EXIF 一行：`2023-05-12 14:03 · Sony ILCE-7M4 · FE 35mm F1.4 GM · f/1.4 · 1/250 · ISO 100`。来自 `Browse.Item get_exif`，打开灯箱后再拉，不阻塞出图。缺的字段跳过，不显示占位。
- 键盘：`←` `→` 切换，`Esc` 关闭，`i` 显示/隐藏 EXIF 行。
- 翻到已加载页边缘时按 §5.2 继续拉下一页。

DoD：切 30 张关闭后 heap 回到打开前 ±10MB；网格继续滚无额外卡顿。

---

## 6. 性能规则

预算在 §1.1。这一节是达到预算的具体做法，全部 MUST。

### 6.1 网格渲染

- 只渲染视口 ±1 屏的格子。DOM 里格子数 ≤ 3 屏。
- 格子等大正方形，`object-fit: cover`。不做瀑布流、不按宽高比排版：变高布局让「offset → 位置」不再是 O(1)，时间轴就不可能跟手。
- 一个滚动监听，rAF 合并。不给每个格子挂 IntersectionObserver 或独立状态。
- 格子出屏后立刻把 `<img src>` 置空，浏览器会中止下载。
- `<img decoding="async">`。占位是纯色块 `#222`，不做 shimmer。
- 三档密度：格边 120 / 160 / 240 px，默认 160。列数 = `floor(可用宽 / (格边 + gap))`。
- 缩略图档：格边 ≤ 200 用 `sm`，否则 `m`。网格永远不请求 `xl` 或原图。

### 6.2 稀疏列表布局算法

```
输入：buckets[k] = { year, month, count }，倒序；cols；cell；gap；header = 28

rows[k]   = ceil(count[k] / cols)
height[k] = header + rows[k] * (cell + gap)
top[k]    = k == 0 ? 0 : top[k-1] + height[k-1]
prefix[k] = k == 0 ? 0 : prefix[k-1] + count[k-1]
totalHeight = top[last] + height[last]

由 scrollTop 定位：
  二分找 k，使 top[k] ≤ scrollTop < top[k] + height[k]
  r      = max(0, floor((scrollTop - top[k] - header) / (cell + gap)))
  offset = prefix[k] + r * cols
  page   = floor(offset / 200)

由全局 offset 反查位置（时间轴、恢复位置用）：
  二分找 k，使 prefix[k] ≤ offset < prefix[k] + count[k]
  y = top[k] + header + floor((offset - prefix[k]) / cols) * (cell + gap)
```

改密度或窗口宽度时重算数组，保持当前视口第一项的全局 offset 不变。

### 6.3 网络

- 页大小 200。同一页只允许一个在途请求。
- 普通滚动按有界频率加载缺失的可见页，不要求用户先停下；可见页先于方向性 ±1 屏预取。拖轴期间不拉，释放后填满落点视口。
- 切换筛选、文件夹或空间时，取消过期的客户端、网关排队及上游请求；旧请求的重试不能进入新结果集。共享请求仅在最后一个消费者离开时取消。
- 视口内缩略图优先；±1 屏预取用 `fetchpriority="low"`。
- 切筛选时 abort 所有在途列表请求和预取。
- 网格页 `additional` 只带 `thumbnail,resolution,orientation`。`exif` 只在灯箱拉。

### 6.4 缓存

- 缩略图 URL 形如 `/api/thumb/{id}/{cache_key}/{size}`。`cache_key` 变了 URL 就变，所以网关对该路径返回 `Cache-Control: public, max-age=31536000, immutable`。
- 列表、桶、facet 响应 `no-store`，由前端内存缓存。
- SW 缓存是 P1，先靠 HTTP 缓存。

### 6.5 内存

- 每个网格引擎的当前结果与最多 3 个最近查询快照共用 40 页上限（8000 项元数据，约 2~4MB）；优先淘汰最旧历史，再按距当前视口最远淘汰活动页。历史最多复用 30s，不因访问或仅刷新桶而续期。
- 元数据只存 DTO 字段，不保留官方 `additional` 原始对象。
- 灯箱关闭后没有任何 `xl` 图引用留在内存。

### 6.6 网关

- 到 NAS 的连接复用（keep-alive 池）。
- 信号量：缩略图并发 8，列表 / 桶 / facet / count 并发 2，超出排队。队列 > 200 时对新请求返回 503，前端当占位处理，不弹错。
- 超时：列表 10s，缩略图 15s。
- 缩略图请求转发前检查该档状态，非 `ready` 直接 404，不打 NAS。
- 每个请求分开记录排队时间、上游耗时、缓存命中和结果码。不记 sid、不记密码、不记完整 URL 参数。
- 对外只暴露 §8.2 白名单。

### 6.7 怎么测

仓库放 `docs/PERF.md`，写清 §1.1 每项的操作步骤、录制方法、截图位置。每个里程碑结束跑一遍，结果贴进 PR。

---

## 7. UI/UX 规范

目标是「看图的工具」。少装饰，把像素留给图。

> 2026-10 视觉升级：顶栏改为两行、轴改为独占一列、格子按可用宽度铺满；
> 允许 chrome（顶栏、弹层、灯箱控件、登录页）使用短动效、精细描边与
> 磨砂材质。网格本身仍不做逐格动画或放大。以下数值以本节为准。

### 7.1 布局与尺寸

- 顶栏 96px 固定，两行。上行 54px：视图切换（时间线 / 文件夹）、空间切换、右侧关键词框 260px、「约 N 项」、密度切换、账号菜单。下行 42px：筛选芯片条（可横向滚动）。
- 文件夹视图左栏 240px，可收起到 0；宽度记 localStorage；≤ 720 宽时上限 46vw。
- 右轴 56px 独占一列（不覆盖照片）；hover 或拖动时展开到 84px 显示完整年月。
- 网格 gap 2px；格子宽度按可用宽度铺满（密度值是目标，不是固定格宽）。月节头 28px sticky，文字「2023 年 5 月 · 312 项」。
- 1920 宽为基准，≥ 320 可用。≤ 1000 关键词框收为图标、计数隐藏；≤ 720 收紧控件、密度切换隐藏；≤ 560 搜索聚焦时导航让位。

### 7.2 视觉 token（唯一主题，深色）

```
--bg: #0a0a0b     --surface: #101012   --surface-2: #16161a
--border: rgba(244,242,239,.08)       --border-strong: rgba(244,242,239,.16)
--text: #f4f2ef   --muted: #a19c94     --faint: #8b857c
--accent: #6fe3c4 --accent-ink: #06231d (= accent 上的文字色)
--danger: #ff8a7a --placeholder: #151517

字体：system-ui 栈（含 PingFang SC），不引入 web font
字号：11/12（标注）/ 13（控件）/ 14（正文）/ 16（卡片标题）/ 20（页标题）
圆角：4 / 8 / 12 / 16（4 pt token 刻度；pill 为胶囊/圆）。阴影只用于弹层与登录卡片。
渐变只用于氛围光（登录页）与磨砂 chrome，不做渐变按钮/文字。
```

### 7.3 筛选芯片条

- 每个维度一个按钮：`日期` `人物` `相册` `相机` `镜头` `标签` `评分`。点开是弹层，不是页面、不是抽屉。
- 弹层 320px 宽，最高 480px：顶部搜索框自动聚焦；下方列表，每行 = 头像/封面（人物、相册才有）+ 名称 + 右对齐张数（有才显示）+ 复选框。列表虚拟滚动（相机镜头可能几百个）。
- 勾选即生效，300ms 防抖，没有「确定」按钮。点外面关闭。
- 已选条件在按钮上以数字标记（`人物 2`），并在芯片条展开为可点掉的芯片：`甲 ×`、`Sony ILCE-7M4 ×`。超一行折叠为 `+3`，点开显示全部。
- 有任何条件时才出现「清空」按钮。
- 关键词框回车触发。关键词模式下其他芯片置灰 + 一句提示。
- 弹层加载中显示 3 行灰条占位，不用 spinner。
- 日期弹层：两个日期输入 + 快捷项「今年」「去年」「近 30 天」。

### 7.4 时间轴

- 年标签 12px faint 色；当前视口年份用 text 色 + 左侧 2px accent 竖条。
- hover 出现 26px 高的横条跟随指针，旁边浮标签「2019 年 3 月」。
- 拖动中指针 `grabbing`，网格同步滚动（占位格）。
- 展开/收起 180ms 缓动；不做惯性、不做位移动画。

### 7.5 网格与格子

- 格子只有图。允许 1px 描边 hover 环与轻微亮度变化；不显示文件名、不做放大、不做遮罩文案。
- 视频右下角 11px 播放图标 + 时长（P1）。Live Photo 左上角小圆点。
- 占位 `#151517`，出图不加淡入。
- 缩略图 `broken`：居中破图图标（muted 色），仍可点开灯箱尝试 `xl`。
- 首屏：直接渲染占位格（桶已知），不做整页 skeleton。

### 7.6 灯箱

- 全屏纯黑。图 `object-fit: contain`。
- 左右箭头只在鼠标移动时出现，2s 不动隐藏。右上角关闭。右下角「原图」链接。
- 底部 EXIF 胶囊，12px muted，默认显示，`i` 切换。
- 打开 280ms 淡入；控件材质统一为磨砂胶囊，2s 无指针活动后箭头与播放条 180ms 淡出。尊重 `prefers-reduced-motion`。
- 第一张按 `←` 或最后一张按 `→` 什么都不发生，不循环、不提示。

### 7.7 状态

| 状态 | 表现 |
|---|---|
| 首次加载 | 顶栏 + 占位格，无全屏 loading |
| 空结果 | 网格中央一行「没有符合条件的照片」+「清空筛选」链接 |
| 空文件夹 | 「这个文件夹没有照片」 |
| 请求失败（网络 / 5xx） | 自动重试一次；再失败顶部居中 toast 4s「加载失败 · 重试」，已加载内容保留 |
| NAS 忙（网关 503） | 占位格保留，滚动停止后自动重试，不弹 toast |
| 会话过期 | 内嵌登录框，背景保持 |
| facet 不可用 | 对应按钮不渲染，不提示 |

### 7.8 键盘

- 全局：`/` 聚焦关键词框；`Esc` 关弹层
- 关键词输入框：`Enter` 提交搜索
- 灯箱：`←` `→` `Esc` `i`；`Space` 播放/暂停幻灯片（输入框和按钮保留原生键盘行为）
- 筛选列表：`↑` `↓` 移动，`PageUp` / `PageDown` 翻页，`Home` / `End` 首尾，`Enter` / `Space` 选择；搜索框 `↓` 进入列表
- 网格方向键导航是 P1，当前延后，见 `docs/IMPLEMENTATION-STATUS.md`
- 所有可点元素有可见焦点环（accent 2px）；文字对比度 ≥ 4.5:1；`<img alt>` 用文件名

### 7.9 文案

- 按钮 ≤ 4 个汉字，标签 ≤ 6 个。
- 错误文案 = 发生了什么 + 用户能做什么。不用「哎呀」「出错了」「未知错误」。
- 不用感叹号。数字半角。
- 时间 `2023-05-12 14:03`，节头 `2023 年 5 月`。

### 7.10 禁止

瀑布流；每格动画；全屏 spinner；「加载更多」按钮；筛选独立页或抽屉；hover 放大；渐变按钮/文字；遮罩式 hover 文案；引入 UI 组件库（体积预算）；浅色主题。滚动条限为细窄中性样式（时间轴是独立元素）。

---

## 8. 技术方案

### 8.1 架构

固定用网关。原因：DSM 不发 CORS 头，sid 不该进浏览器，限流要有一个地方做。

```
浏览器 ──HTTP(S)──▶ 网关（Docker，同一局域网或 NAS 上）──HTTPS──▶ DSM /webapi
```

网关职责：会话映射、API 白名单、字段映射（官方 → DTO）、并发限流、缩略图缓存头、facet / 桶缓存、日志。前端只认 DTO。

默认栈（不想做选择就用这个）：

- 前端：TypeScript + React 19 + Vite。不用 UI 库。虚拟列表自写（§6.2 只有几十行）。
- 网关：TypeScript + Node 20 + Fastify，undici 连接池。
- 单 Dockerfile 多阶段构建，网关同时托管前端静态文件。

想换栈可以，但 §6 的规则和 §1.1 的预算不变。

### 8.2 API 映射（网关白名单，全部只读）

| 用途 | 官方 API / method | 关键参数 | 备注 |
|---|---|---|---|
| API 版本 | `SYNO.API.Info query` | `query=SYNO.Foto.,SYNO.FotoTeam.,SYNO.API.Auth` | 启动时拉一次，写日志和 API_MAP |
| 登录 / 注销 | `SYNO.API.Auth login / logout` | `account, passwd, otp_code, enable_device_token, device_name, device_id` | |
| 列表 | `SYNO.Foto.Browse.Item list / list_with_filter` | `offset, limit, sort_by, sort_direction, additional, folder_id, album_id, 筛选参数` | |
| 总数 | `Browse.Item count / count_with_filter` | 同上 | |
| 桶 | `Browse.Timeline get / get_with_filter` | 筛选参数 | 当前网关实现 |
| 元数据恢复 | `Browse.Item get` | `id` | 媒体侧缓存淘汰后的鉴权恢复 |
| facet | `SYNO.Foto.Search.Filter list` | | 缓存 10 分钟 |
| 关键词 | `SYNO.Foto.Search.Search list_item / count_item` | `keyword, offset, limit, start_time, end_time` | |
| 相册 | `Browse.Album list` | `additional=["thumbnail"]` | normal + condition |
| 人物 | `Browse.Person list` | `additional=["thumbnail"]` | 或直接用 facet `person` |
| 文件夹 | `Browse.Folder list` | `id` | |
| 缩略图 | `SYNO.Foto.Thumbnail get` | `id, cache_key, type="unit", size, _sid` | |
| EXIF | `Browse.Item get_exif` | `id` | |
| 原图 | `SYNO.Foto.Download download` | `unit_id=[id], cache_key` | 新标签页 |
| 视频 | `SYNO.Foto.Streaming streaming` | | P1 |
| 共享空间 | 以上全部换前缀 `SYNO.FotoTeam.*` | | P1，网关按 `space` 路由 |

不在表里的 method 一律 403。探针工具可单独研究 Diff、Folder get/count 和 Item basic timeline 方法，但这些研究方法不在运行时网关白名单内。

### 8.3 DTO（前端唯一认的形状）

```ts
type Space = 'personal' | 'shared'

type Asset = {
  id: number
  type: 'photo' | 'video' | 'live'
  takenAt: number                 // 秒，见 §8.4
  folderId: number
  cacheKey: string
  thumb: { sm: boolean; m: boolean; xl: boolean }   // 是否 ready
  width?: number; height?: number; orientation?: number
  rating?: number
  duration?: number               // 视频，P1
}

type Bucket = { year: number; month: number; count: number }

type Facets = {
  person: { id: number; name: string; count: number; coverId?: number }[]
  camera: { id: number; name: string }[]
  lens:   { id: number; name: string }[]
  tag:    { id: number; name: string }[]
  album:  { id: number; name: string; coverId?: number; coverCacheKey?: string; count?: number }[]
  hasRating: boolean
}

type Filter = {
  space: Space
  from?: number; to?: number      // 秒
  folderId?: number; includeSub?: boolean
  albumIds: number[]; personIds: number[]; cameraIds: number[]; lensIds: number[]; tagIds: number[]
  ratings: number[]               // 1..5
  itemType?: 'photo' | 'video'
  q?: string                      // 非空时其他条件失效（P0）
}

type Page = { offset: number; items: Asset[] }
```

网关接口：

```
POST /api/login            { account, password, otp? }        → 204 + cookie
POST /api/logout
GET  /api/facets?space=
POST /api/buckets          Filter                             → Bucket[]
POST /api/items            Filter + { offset, limit }         → Page
POST /api/count            Filter                             → { total }
GET  /api/folders?space=&parent=
GET  /api/exif/:id
GET  /api/thumb/:id/:cacheKey/:size                           → 图，immutable
GET  /api/original/:id
GET  /api/video/:id                                              → 视频（D32：Streaming 优先、Download 兜底）
```

### 8.4 已知的坑（MUST 处理）

1. **时区**：官方 `time` 是「本地时间当作 UTC 编码」的秒数（facet 的月桶边界正好落在 UTC 零点）。前端用 UTC 格式化显示，不套浏览器时区，否则日期整体偏移。
2. **缩略图状态**：`additional.thumbnail.{sm,m,xl}` 为 `"ready"` 才请求；`preview: "broken"` 是常态，忽略。
3. **cache_key** 格式 `{id}_{ts}`，缩略图重新生成时会变，因此可以当 immutable 缓存键。
4. **参数编码**：数组和字符串要 JSON 编码（`person=[1,2]`、`sort_by="takentime"`），不是逗号分隔、不是裸字符串。
5. **错误码**：119 = sid 失效。Photos 自己的错误码以 API_MAP 实测为准。
6. **自签证书**：网关提供 `NAS_TLS_INSECURE=true` 或 `NAS_CA_FILE` 两种选项，默认严格校验；同时设置时 `NAS_CA_FILE` 优先，保持严格校验。
7. **并发会话**：每个用户会话对应一个 NAS sid；DSM 可能限制同账号并发数，登录失败时文案要提示。
8. **明文口令**：网关走 HTTP 时密码明文过网。README 写明：要么给网关配 HTTPS，要么只在可信局域网用。

### 8.5 配置（环境变量）

`NAS_URL`（如 `https://192.168.1.10:5001`）、`NAS_TLS_INSECURE`、`NAS_CA_FILE`、`PORT`、`SESSION_SECRET`、`THUMB_CONCURRENCY=8`、`LIST_CONCURRENCY=2`、`FACET_TTL=600`、`LOG_LEVEL`。

---

## 9. M0 探针清单

在实机上逐项跑，把请求、响应节选、耗时写进 `API_MAP.md`。任何一项「否」都在 §13 记一条决策。

| # | 验证项 | 通过标准 | 不通过时 |
|---|---|---|---|
| 1 | `Auth login` 带 `otp_code` + `enable_device_token` | 拿到 sid、did；第二次用 did 免 OTP | 记入限制：每次登录要 OTP |
| 2 | `Search.Filter list` 返回哪些 facet；有没有 rating；「未评分」怎么表达 | 记录键名 | 缺的维度隐藏 |
| 3 | `list_with_filter` 同时带 `time + person + camera + lens` | 结果是交集 | 停，重新评估 P0 |
| 4 | `list_with_filter` 带 `album_id` | 接受且可与其他条件叠加 | 相册变成独占条件 |
| 5 | `count_with_filter` 同参数 | 返回总数 | 不显示「约 N 项」 |
| 6 | `Browse.Timeline get` 与 `list_basic_timeline_info_with_filter` 带筛选参数 | 得到按年月的 count | 两者都不行则用 facet `time` + 逐月 `count_with_filter` 凑桶（慢，记风险） |
| 7 | `Search.Search list_item` 带 `person` 参数 | 是否生效 | 维持关键词独占 |
| 8 | `folder_filter` 带父目录 id | 是否含子目录 | 不做「含下级」 |
| 9 | `Thumbnail get` 带 `_sid` + `cache_key`；`xl` 为 `broken` 时的响应；响应头 | 记录 200 / 404 行为与 `Cache-Control` | |
| 10 | `list_with_filter` 的 `limit` 上限；`offset=20000` 耗时 p50 | 记录数值 | > 1s 启用 §5.3 按月定位降级 |
| 11 | 人物、相册封面缩略图怎么取 | URL 可用 | 用首字缩写占位 |
| 12 | 写方法（如 `Browse.Item set`）在白名单外 | 网关 403 | |

---

## 10. 里程碑

**M0 探针（2~3 天）**
§9 全部跑完，`API_MAP.md` 产出。网关能登录、能拉 200 项、能出缩略图。DoD：§9 表格填完，无空格。

**M1 能看（1~2 周）**
网关白名单 + 前端时间线 + 稀疏列表 + 时间轴（年）+ 灯箱。DoD：§1.1 首屏、滚动、内存、跳转四项达标；§11 用例 1、3、6、12。

**M2 能筛（1~2 周）**
facet 弹层、芯片、人物 / 相册 / 相机 / 镜头 / 标签 / 评分 / 日期 / 关键词、count。DoD：§11 用例 2、7~11。

**M3 能住（选做）**
文件夹树、记住位置、共享空间、视频、月刻度密度条。

---

## 11. 验收用例

1. 库 ≥ 2 万项，时间线连续滚 2 分钟，无 long task > 100ms，heap 增长 ≤ 50MB。
2. 选「2023 年 + 某标签」，首屏 ≤ 2s 出图，网关日志里只有桶、count、一页列表和视口缩略图请求。
3. 灯箱切 30 张后关闭，heap 回到 ±10MB，再滚网格无额外卡顿。
4. 官方 Photos 新导入的图，60s 内桶刷新后出现，不自建索引。
5. 在 DSM 注销会话后，下一请求弹内嵌登录框，重登后回到原位置，无坏图死循环。
6. 拖年份轴到 2018，≤ 1.5s 落到 2018 首屏，中途占位格不消失。
7. 选官方某个人物，只出该人物照片；名字与群晖里显示的一致。
8. 选某个官方相册，网格内容与官方 App 该相册一致（排序允许按拍摄时间）。
9. 相机、镜头列表能列出库里真实机身 / 镜头；选 `ILCE-7M4` + 某支镜头，结果与官方 Web 同类筛选一致。
10. 日期 + 相册 + 人物 + 相机同时生效，结果是交集；清空后回到全库时间线，桶和轴同步复原。
11. 快速拖轴 5 秒，拖动中列表请求为 0；释放后拉齐可见页（同一页不重复），列表并发不超过 2、媒体总并发不超过 8。
12. 首包 JS + CSS gzip < 300KB。
13. 断开 NAS 电源，界面出 toast 和重试按钮，已加载的格子不消失，不白屏。

---

## 12. 风险

| 风险 | 对策 |
|---|---|
| 筛选参数名因 Photos 版本不同 | M0 抓包，网关映射层集中处理 |
| `list_with_filter` 深 offset 慢 | M0 #10 测；慢则 §5.3 按月定位 |
| 关键词不能叠加其他条件 | P0 关键词独占，UI 明示 |
| 缩略图未生成 | 状态非 `ready` 不请求，显示破图图标 |
| NAS 自签证书 | 网关 `NAS_CA_FILE` / `NAS_TLS_INSECURE` |
| 2FA 强制 | `enable_device_token` 记设备；不行就每次填 OTP |
| 官方限流 | 网关信号量 8 / 2 + 队列 |
| 时区偏移 | §8.4 #1，UTC 显示 |
| 库中途变化导致桶与页错位 | 60s 重拉桶，页条数异常时重拉 |

---

## 13. 决策记录

| # | 决策 | 原因 |
|---|---|---|
| D1 | 分页用 offset/limit + 稀疏虚拟列表，桶决定布局；不用「游标」 | 官方无游标；总数与月桶可预知，跳转不需要重头滤 |
| D2 | 相机 / 镜头枚举来自 `Search.Filter` facet，不做网关 EXIF 聚合 | facet 已有 id 与名称 |
| D3 | 关键词 P0 独占，不与其他条件叠加，不做客户端过滤 | 独立接口，未确认可叠加 |
| D4 | 网关持 sid；不静默重登；过期弹内嵌登录 | 静默重登要求持有密码 |
| D5 | 评分是多选数组，不做「≥ n」 | API 参数是数组 |
| D6 | 标签升 P0 | 与人物同机制，零成本 |
| D7 | 砍网格多选 | v0.1 无批量操作 |
| D8 | 灯箱大图 = `xl`；原图新标签页 | RAW / HEIC 只能靠转码档 |
| D9 | 格子等大正方形，不做瀑布流 | O(1) 定位是时间轴跟手的前提 |
| D10 | 时间轴按张数比例，不按时间比例 | 稀疏年份不占空间 |
| D11 | 只有深色主题 | 体积与工期 |
| D12 | 拍摄时间按 UTC 显示 | 官方时间字段是本地时间当 UTC 编码 |
| D13 | 缩略图并发限制在网关，不在前端 | HTTP/2 下浏览器无并发上限 |
| D14 | 前端栈定为 React 19 + TypeScript 7（Vite 8 / Vitest 5）；§6 规则与 §1.1 预算不变 | 用户明确选择；§8.1 允许换栈 |
| D15 | 不做 mock DSM：单元测试用实机抓取的响应 fixture，集成 / E2E 全部打实机 | 用户明确要求以实机为准 |
| D16 | TypeScript 暂用 5.9.3，不用 7.0.2 | typescript-eslint 8.69 不支持 TS 7.0，`pnpm lint` 直接崩溃（报 "typescript-eslint does not support TS 7.0"）；按既定规则不与工具链对抗。等 typescript-eslint 支持 TS ≥7.1 的版本发布后整体升级 |
| D17 | 登录页的 NAS 地址经既有免认证路由 `GET /health`（`{ ok, nasUrl }`）获取，不在 §8.3 新增 /api 接口 | §5.1 要求登录页（登录前）显示 NAS 地址；/health 已存在且无认证；新增 /api 路由会破坏「§8.3 之外 /api/* 一律 404」的既定接口面 |
| D18 | 本 DSM 的 Photos 索引根目录是测试账号的 `/home/Photos`（不是 `/home/Photo`）：媒体库根目录定为 `/home/Photos`，已把原种到 `/home/Photo` 的整棵树搬过去（`SYNO.FileStation.Rename` 换根，2026-09-08）；工具包的路径常量、验证脚本、文档一律用 `/home/Photos` | 用户实机定位（2026-09-08）：种库后 Photos 接口一直返回空，根因是 DSM 的 Photos 应用只索引 `/home/Photos`，而种子落在了 `/home/Photo`——DSM 本身健康。另实测该账号 `FileStation.CopyMove` 一律 400（非管理员账号不可用），`Rename` 同参数编码可用，故搬迁用「空 Photos 目录改名让位 → 种子根目录改名就位」的换根方案，全程零删除 |
| D23 | 桶数据用 `Browse.Timeline get(_with_filter)`，读 `data.section[].list[]` 的日条目 `{year,month,day,item_count}`，聚合前先按 (年,月,日) 去重（首个出现为准）；`time` 过滤的 end 边界按天包含，网关把 `to` 归一到「所在日的 23:59:59」再发 | 实测（2026-09-08，20,066 项终态）：索引中途 DSM 分页重快照会产生重复日条目使总和膨胀（实测 213,768 vs 20,066），终态无重复、去重为恒等；边界实测 end=6-1 00:00 → 357（6 月 1 日混入），end=5-31 23:59:59 → 346（精确 5 月） |
| D24 | 原图与视频播放按 `additional.thumbnail.unit_id` 寻址（`Download.unit_id` / `Streaming.id`，与 `item.id` 是不同 id 空间）；cache_key 可省略；伪 id 返回 HTTP 200 + JSON 错误 117，要嗅探 envelope 而非状态码 | 实测：`unit_id=[260729]` 返回 item 自身文件；用 item id 空间请求返回错误 117。网关在页响应时把 unit_id 留存在服务端（近期资产侧缓存），DTO 不新增字段 |
| D25 | `rating=[0]` = 未评分（全部未评分库上 `[0]`=全部 20,066、`[1..5]`=0）；`get`/`list` 行不携带 rating 字段，评分仅用于筛选/计数，P0 无星级展示；DTO 的 `hasRating` 由 facet 是否含 `rating` 键推导，与行数据无关 | 实测（2026-09-08 填充库） |
| D26 | 深分页 offset=20000 p50 = 1572 ms > 1 s ⇒ §5.3 按月定位降级模式启用（注意：本机 NAS 基线 offset=0 也 ~1.5 s，深分页仅 +100 ms；门限按 §9 #10 绝对值执行）；limit 无截断（≤5000 实测），网关仍按 200 一页 | 实测（2026-09-08）；依赖桶缓存，不发深 offset |
| D27 | 缩略图陈旧保护在网关侧：NAS 对错误/陈旧 cache_key 照样 200 返回当前缩略图（不校验），且响应无 Cache-Control——网关自行校验 cacheKey 并自设 immutable 头；子 240px 原图三种尺寸均 404（即使 DTO ready）→ 按损坏图占位 | 实测（2026-09-08） |
| D28 | 新导入可见性：File Station 新上传 ~20 s 入索引，但首索引 `time` = epoch÷1000（1970 排尾）且 exif 为空串，元数据扫描数小时后修正——按原样展示（不伪造数据），60 s 桶刷新会看到修正后移动 | 实测（tiny 探针图两次捕获该瞬态，2026-09-08） |
| D29 | 本 DSM 构建上 3 组种子实况对永不合并（合成 MOV 缺 Apple 实况配对元数据；真实配对需 iOS 实拍）——Photos 索引把每对按独立行服务：20,003 照片 + 63 视频 = 20,066 项，无 `type:'live'`；网关 Asset mapper 原样透传 `type:'live'`，未来真实 iOS 实况照片自动流入、零代码改动；验证合同的 live 腿豁免（VAL-GW-003/VAL-TL-018/VAL-LB-016，video 腿仍是通过标准），实况照片 UI 验证移至用户手动清单（真机 iOS）；「实况对计一次」的 20,063 旧计数声明全部更正为 20,066 项 | 实测（2026-09-08，m0 用户测试 round 1 / flows/dto-encoding.json）：种子库中零 `type:'live'` 行，20,066 = 20,003 + 63；DSM 从未把同名 JPEG+MOV 配对——诚实记录，不在 mapper 里「修」实况配对 |
| D30 | §8.3 Asset DTO 增加 `filename: string`（官方行原名的展示字符串；`filesize`/`indexed_time`/`owner_user_id`/`additional` 仍一律剥离）。§7.8 要求 `<img alt>` 用文件名，VAL-UI-018/VAL-TL-019 也以「DTO 显示的文件名」为核对基准——无此字段前端只能伪造名称，违反「不造假数据」约束 | 时间线网格实现需要（2026-09-08，timeline-grid-core）：DTO-only 边界不变，filename 是唯一为满足 §7.8 无障碍要求而放行的展示字段 |
| D31 | **相册维度隐藏**：网关 `/api/facets` 不再返回 `album` 键（前端按 VAL-FLT-002 规则不渲染「相册」按钮），`/api/items|count|buckets` 收到非空 `albumIds` 直接 400（带 D31 说明，绝不静默返回未过滤的整库）；`album_id` 永不发往 NAS。相册条目接口的 DTO 映射代码与前端 popover/chip 代码保留为休眠路径，按本节恢复即可 | 实测（2026-09-09，用户建好 「Mission Fixture」 id=9 后复测）：本 DSM 构建所有 with_filter 接口**静默忽略** `album_id`——`list_with_filter album_id=[9]` 返回整库（13 项相册返回 20+ 行，takentime-desc 恰好把相册照片排在最前掩盖了忽略）、`count_with_filter` 返回 20067、`Timeline get_with_filter` 返回 116 个整库桶；`Album list_item` 全版本 103（方法不存在），`Album.get` 仅元数据，`Browse.Item list` 的 `album`/`album_id` 参数同样被忽略；社区文档（zeichensatz/SynologyPhotosAPI）确认普通相册无条目接口。按 §0「官方 API 做不到 → 隐藏界面 + §13 记决策，不造假数据」执行；VAL-FLT-012/017/023 的相册腿重划为「相册按钮不渲染、albumIds 被网关 400 拒绝」；VAL-CROSS-013 的相册→灯箱→原图链同样重划——相册腿 N/A（无相册条目数据源），其可测核心「原图在新标签打开 + 字节可 curl 验证」改经普通灯箱路径验证（2026-09-10 实测：`/api/original/:id` 200 + image/jpeg + Content-Length 64664）。若未来 DSM 提供相册条目接口（或出现合法网关 facade），按本节恢复相册维度 |
| D32 | **视频播放网关路由**：新增 `GET /api/video/:id`（§8.3 接口面扩展）——先试 `SYNO.Foto.Streaming streaming`（unit_id 空间，D24），404/错误信封则兜底 `SYNO.Foto.Download download` 的原 MP4；双腿皆败 → 404「视频无法播放」；灯箱 `<video>` 走该单一 URL（muted 自动播放循环），源 404 时 overlay/导航/「原图」不受影响 | 实测（2026-09-10，video-live）：本 DSM 构建 60 MP4 全部未转码 → Streaming 对一切合法 quality 404 text/html，兜底 MP4 可播（`/api/video/261055` 200 video/mp4 52,887 B，与 `/api/original/261055` 字节一致；真机灯箱 paused=false、currentTime=3.26）；官方播放器 quality 阶梯/HLS-vs-progressive 走查未捕获（headless DSM-web 超出本次范围）——断言播放行为，不依赖播放器内部机制 |
| D33 | **网关内存缩略图字节缓存**（有界 LRU，`THUMB_CACHE_MB` 缺省 64，0 关闭；键 `itemId:size:cacheKey`，命中零 NAS 调用、不占信号量；仅缓存已通过信封嗅探 + `image/*` 校验的响应；单飞合并并发未命中）：VAL-PERF-001/005/006 的冷缓存首屏 3.3–5.0s 瓶颈是本机硬件下 ~77 次 `Thumbnail get`（~100–300 ms/次，≤8 信号量串行）的纯 NAS 往返，客户端管线已被 VAL-PERF-011 证明最省。缓存按 cacheKey 寻址（缩略图重生成即换 key → 天然失效，无 TTL 需求），与浏览器侧 immutable 头同一失效契约。注意：网关冷启动后的**首个**冷浏览器视口仍是 NAS 地板（需先经一次预热加载），预算条件「warm gateway」自此含缩略图缓存已预热。用户拍板（2026-09-10）：出资优化而非重划预算 | VAL-PERF-001/005/006 实测 FAIL（docs/PERF.md 2026-09-09/10）；PRD §13 既有「拿不准先记决策」通道；perf-budget-followup 的 expectedBehavior 预留此修复路径 |
| D34 | **§1.1 时间预算维持 1.5s/2s 不变，接受本机（DS420j）实测偏差**：D33 落地后实测首屏 1551–1684 ms、轴跳 1579–1902 ms（有 NAS 字节时），仍差 50–400 ms——根因是该机 `Item list` 基线 ~1.5 s（D26）且缩略图 URL 必须等页 DTO（D24）、列表缓存被 §6.4 禁止（VAL-TL-012），软件已到头。用户拍板（2026-09-10，三选一选 b）：预算保留为「目标硬件」值，验收报告（docs/ACCEPTANCE.md §b）按「DS420j 偏差已接受」记录，VAL-PERF-001/006 据此在 misc-1 关闭；筛选响应 VAL-PERF-005 在 D33 后六跑全过（最差 1774 ms），如实转 passed。若未来硬件变化（SSD 缓存层/换机），按本节复核 | 实测（2026-09-10，docs/PERF.md D33 节：6+3 跑全记录，VAL-PERF-013 边际复测已执行）；perf-budget-followup expectedBehavior 第二分支（预算经决策记录正式处置并记入 PERF.md）——本条即该决策记录 |

---

## 14. 交付

- `README.md`：Docker 运行、反代示例、环境变量、HTTP 明文风险说明
- `API_MAP.md`：§9 结果、官方 method ↔ DTO 字段映射、各 API 版本号
- `docs/PERF.md`：§1.1 测量步骤与最近一次结果
- 不修改 NAS 上 Photos 安装目录

---

## v0.1 → v0.2 变更

- 删除「游标分页」表述，改为稀疏虚拟列表 + 桶（§5.2、§6.2、D1）
- 相机 / 镜头改用官方 facet id，删除 EXIF 聚合方案（§5.5、D2）
- 关键词独占（§5.5、D3）
- 会话模型统一为网关持 sid，删除浏览器存 sid 与静默重登（§5.1、D4）
- 评分定为多选数组（D5）；标签升 P0（D6）；砍网格多选（D7）
- 灯箱大图定为 `xl`（§5.6、D8）
- 新增 §6 性能规则、§6.2 布局算法、§6.6 网关限流
- 新增 §7 UI/UX 规范
- 新增 §8.4 已知的坑（时区、缩略图状态、参数编码、证书）
- 成功标准加测试条件与测量方法（§1.1）
- M0 清单改为 12 条可打勾的具体调用（§9）
- 新增 §13 决策记录
