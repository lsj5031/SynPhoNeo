# 真机摸底：筛选与搜索（2026-12-08）

对象：本仓库用的那台 DSM（`nas.config.json` 里配的地址），用应用自己落盘的会话直接发请求，
不经过密码与验证码，也不打印地址、账号、sid、did 的任何一位。所有数字都是**真机**上的单次采样，
不是压测；NAS 忙闲差别很大（同一个 `count` 两次分别 134 ms 和 3,780 ms）。

复现方式：会话文件在 `%APPDATA%\io.github.lsj5031.synphoneo`，用它发 `entry.cgi` 的 POST
（参数见下表）。探测脚本是临时的，没有进仓库。

## 1. `SYNO.API.Info` 里有什么

`query=all` 一共 73 个 `SYNO.Foto*` API，其中 `SYNO.FotoTeam.*` 是共享空间那一组，个人空间用到的是：

| 用途 | API | 版本 |
| --- | --- | --- |
| 时间线桶 | `SYNO.Foto.Browse.Timeline` | 6 |
| 照片列表/计数 | `SYNO.Foto.Browse.Item` | 7 |
| 文件夹 | `SYNO.Foto.Browse.Folder` | 2 |
| 相册 | `SYNO.Foto.Browse.Album` / `Browse.NormalAlbum` / `Browse.ConditionAlbum` | 5 / 4 / 4 |
| 人物 | `SYNO.Foto.Browse.Person` | 3 |
| 标签 | `SYNO.Foto.Browse.GeneralTag` | 2 |
| 相机/镜头/光圈等维度 | `SYNO.Foto.Search.Filter` | 4 |
| 关键词搜索 | `SYNO.Foto.Search.Search` | 7 |
| 缩略图 | `SYNO.Foto.Thumbnail` | 2 |

`SYNO.Foto.Search.Filter` 和 `SYNO.Foto.Search.Search` **都存在**（这一点先前的假设是「可能没有」，实测有）。
`Search.Filter list` 返回的键：`aperture, camera, exposure_time_group, favorite, flash,
focal_length_group, folder_filter, general_tag, geocoding, iso, item_type, lens, person, rating, time`——
这就是各维度下拉选项的来源；本库里 `camera` 有 5 个（佳能/索尼/尼康/富士/Pixel），
`general_tag` 与 `person` 都是空数组。

## 2. 每个维度：存在与否、参数名、是否真的过滤

判据：同一个会话里先取 `count_with_filter {}` = **20,067**，再加上该参数看 count 是否变化，
并用 `list_with_filter` 取前几行反查行里的字段。

| 维度 | 参数名 | 存在 | 真的过滤？ | 证据（真机） |
| --- | --- | --- | --- | --- |
| 日期区间 | `time=[{"start_time":秒,"end_time":秒}]` | 是 | **是** | 2023-01-01…01-31 → 334；只给 `start_time`（≥2026-01-01）→ 1,608（= 2026 年 1,608 张）；只给 `end_time`（≤2020-12-31）→ 5,419（= 2017…2020 的 300+3,007+906+1,206）。返回行的 `time` 全在区间内 |
| 日期（另一种写法） | `time_start` / `time_end` 两个标量 | 是（不报错） | **否** | 传 2023-01 的秒数仍返回 20,067 → 静默忽略。正确写法只有上面的 `time=[…]` |
| 文件夹 | `folder_filter=[id]`（递归） | 是 | **是** | 顶层 `/2017`（id 10370）→ 300；返回行的 `folder_id` 是 10371…10382（它的 12 个月子文件夹）→ 递归 |
| 文件夹（只算本级） | 标量 `folder_id=id` + 普通 `count`/`list` | 是 | 是（只算本级） | 同一个 `/2017` → **0**（它自己没直接照片）。客户端这一轮不做「含下级」开关 |
| 相册 | `album_id=[id]` | 参数被接受 | **否** | 唯一一个相册 → 仍然是 20,067（静默忽略）；`Browse.Album list_item` / `Browse.NormalAlbum list_item` 都返回错误 103。**相册维度做不了** |
| 标签 | `general_tag=[id]` | 是 | **无法验证** | `Browse.GeneralTag list` 返回空数组（本库没有标签）；传一个不存在的 id 得到错误 `120 general_tag_policy`——说明 NAS 认得这个参数、只是库里没数据 |
| 人物 | `person=[id]` | 是 | **无法验证** | `Browse.Person list` 空；不存在的 id → `120 person_policy`。没有「未命名人物」以外的数据 |
| 相机 | `camera=[id]` | 是 | **是** | `camera=[180]`（Canon EOS R6）→ 4,057 |
| 评分 | `rating=[1..5]` | 是 | **是**（但没用） | → 5（全库只有 5 张带评分）；而 `list_with_filter` 返回的行里**没有 `rating` 字段**，客户端无法逐张核对，所以这一轮不做 |
| 类型 | `item_type=[0]` / `[1]` | 是 | **是** | 照片 20,004、视频 63 |
| 关键词 | `SYNO.Foto.Search.Search` 的 `count_item` / `list_item` + `keyword=` | 是 | **是** | `keyword=IMG_2026` → 1,596；`keyword=IMG_20260828` → 13，返回的 3 个文件名都含这串；不存在的词 → 0 |

配套的方法名（`Browse.Item` 与 `Browse.Timeline` 都有带过滤的变体）：

| 不带过滤 | 带过滤 |
| --- | --- |
| `count` / `list` | `count_with_filter` / `list_with_filter` |
| `get` | `get_with_filter` |

`Timeline get_with_filter` 会按条件重算桶：`time=[2023-01]` → 3 个 chunk / 28 天 / 合计 **334**，
与 `count_with_filter` 同条件完全一致。所以「筛选后时间线与时间轴跟着重算」有服务端支持，
不是客户端在本地筛。

## 3. 组合

`time` + `folder_filter` 同时传是**与**关系：`/2017` + 2023-01 → 0（该文件夹里没有 2023 年的照片），
`list_with_filter` 也返回 0 行。参数之间没有互相覆盖的迹象。

## 4. 关键词模式的代价

`SYNO.Foto.Search.Search` 只有 `count_item` / `list_item`，没有按月分桶的接口，而且很慢：

| 请求 | 耗时 |
| --- | --- |
| `count_item keyword=IMG_2026`（1,596 条） | 4,746 ms |
| `count_item keyword=IMG_20260828`（13 条） | 2,957 ms |
| `count_item keyword=ZZZZZ-not-a-photo`（0 条） | 3,752 ms |
| `list_item keyword=IMG_2026 limit=3` | 110 ms |

所以关键词模式下界面必须**先给「搜索中…」**，不能假装 300 ms 内必有结果。另外 Web 版的约定是
关键词独占地走搜索、丢掉其他条件（`gateway/src/officialFilter.ts` 的 D3），本轮沿用：有词的时候
日期/文件夹/标签不参与。

## 5. 这一轮的取舍

做：**日期区间**、**文件夹（递归）**、**标签（有数据才显示）**、**关键词搜索**。

不做，以及为什么：

- **相册**：`album_id` 被静默忽略、没有相册条目接口（错误 103）。宁可报「不支持」也不返回未过滤的全库。
- **评分**：只有 5 张、且行里没有 `rating` 字段，无法满足「结果里每张都满足条件」的核对要求。
- **人物**：维度存在，但本库没有任何人物数据，做出来只会是空下拉。
- **相机 / 镜头 / 光圈 / ISO**：真机上确实能过滤（相机 4,057 张），但不在本轮最小版本内；
  参数与 `Search.Filter` 的取法都记在上面，下一轮可以直接接。
- **客户端本地过滤**：不做到。两万条全拉下来在客户端筛既慢又不一致（分页、排序都会对不上服务端的 count）。

## 6. 共享空间：没有参数，是另一套接口

第五轮要做的「个人 / 共享空间切换」，先在真机上找参数（2026-12-08，同一会话）：

| 请求 | 结果 |
| --- | --- |
| `SYNO.Foto.Browse.Item count` | 20,067 |
| `… count` + `space=shared` | 20,067（参数被忽略） |
| `… count` + `shared=1` | 20,067 |
| `… count` + `space=1` | 20,067 |
| `SYNO.FotoTeam.Browse.Item count` | **801**（`success: true`，账号无共享空间权限） |

结论：`Browse.Item` 没有空间参数，DSM 的共享空间是**另一族接口**（`SYNO.FotoTeam.*`），
Web 版的网关也是这么做的——`gateway/src/routes/shared.ts` 的 `apiFor` 按空间换前缀，
不是给同一个接口加参数。所以客户端这一行改成「不做（DSM 无对应接口）」，而不是假装切了一下。
要做的话得整套 `FotoTeam` 前缀 + 权限探测，属于另一轮的活。

## 7. EXIF 与「原图」

| 请求 | 结果 |
| --- | --- |
| `Browse.Item get_exif id=[260945]` | `list[0].exif` = `Manufacturer=FUJIFILM`、`Model=X-T5`、`Lens Model=XF 23mm`、`Date and Time`、`Orientation`… |
| `get_exif id=260945`（标量） | `list: []`——id **必须**是数组 |
| `SYNO.Foto.Download v2 download unit_id=[260729]` | `image/jpeg`，61,959 B（POST 表单） |
| 同一 URL 用 GET + `_sid` | 64,664 B 的 JPEG（可直接交给系统打开） |

本库的 EXIF 只有厂商/机型/镜头/时间，**没有**光圈、快门、ISO——所以灯箱那一行是
「取到什么显示什么」：有就按 `相机 · 镜头 · f/2.8 · 1/250s · ISO 400 · 尺寸` 排，
没有的字段直接不出现，也不写「—」占位。光圈/快门/ISO 的键名（`F Number`、`Exposure Time`、`ISO`）
按 DSM 的命名接上了，遇到带这些字段的库就会显示。

## 8. 缩略图缓存键用哪个字段

`Browse.Item list` 带 `additional: ["thumbnail"]` 时，每行的 `additional.thumbnail` 是：

```json
{ "sm": "ready", "m": "ready", "xl": "ready", "preview": "broken",
  "cache_key": "260729_1787960", "unit_id": 260729 }
```

所以版本字段就是 **`cache_key`**（`<unit_id>_<版本号>`，版本号变了就是另一个缩略图）；
配合 `unit_id` 与尺寸（`sm`/`m`/`xl`）就足以唯一确定一张缩略图。客户端缓存就用
`unit_id + 尺寸 + hash(cache_key)` 做键：照片在 NAS 上被重新渲染（`cache_key` 变）时
自然换一个条目，旧图不会再被显示。

## 9. 文件夹树（2026-12-08）

探测脚本是临时的（`folders.mjs`），用应用自己落盘的会话；一行地址、账号、sid、did 都不打出来。

**接口存在**：`SYNO.API.Info?query=SYNO.Foto.Browse.Folder` → `maxVersion: 2, minVersion: 1`，
`requestFormat: "JSON"`。`Browse.Folder list id=<父 id>` 一次给**一层**：`id=0` 是顶层。

**一行长这样**（真机，`id=0`）：

```json
{ "id": 10370, "name": "/2017", "owner_user_id": 2, "parent": 10255,
  "passphrase": "", "shared": false, "sort_by": "default", "sort_direction": "default" }
```

要点，逐条都是实测：

| 问题 | 实测结论 |
| --- | --- |
| `name` 是段名还是全路径 | **全路径**：顶层 `/2017`，子层 `/2017/01` |
| 有父 id 吗 | 有，字段名 **`parent`**（顶层 11 个节点的 parent 都是根文件夹 10255） |
| 有照片数吗 | **没有**，行里没有任何 `item_count`（`GET / web` 版也没有）；数只能另问 |
| 一次能拉全树吗 | 不能。`recursive=true` 被静默忽略（`id=0` 仍只回 11 行）；`id=<节点>` 才给下一层 |
| 顶层是什么 | 11 个：`/2017`…`/2026` + 一个 `/zz-probe-empty`（以前探测留下的空目录）。子层是月份：`/2017/01`…`/2017/12`，共 12 个 |
| `item_count` 与两种计数 | `/2017`（id 10370）：**递归 300**（`folder_filter=[10370]`）、**本级 0**（`count` + 标量 `folder_id`）。`/2017/01`：递归 28 = 本级 28（叶子） |
| 照片行带文件夹吗 | 带，`folder_id`（例如 `/2017/12` 是 10371），不用额外 `additional` |

所以：**树是懒加载的**（点开一层拉一层），**每个节点的数字要单独 count**，而且
「这个文件夹有多少张」用 `folder_filter=[id]` 的递归计数——与选中它之后网格看到的是同一个数。
客户端实现照此：`src/foldertree.ts` 是纯模型，`library.tsx` 每次 `openTreeFolder` 拉一层、
每个节点 3 个并发地去请求 `count_with_filter`。

真机取样（同一次会话，节点 → 递归计数 / 本级计数）：

| 节点 | id | 递归 | 本级 |
| --- | --- | --- | --- |
| `/2017` | 10370 | 300 | 0 |
| `/2017/01` | 10382 | 28 | 28 |
| `/2017/02` | 10381 | 25 | 25 |
| `/2018` | 10357 | 3,007 | 0 |
| `/2018/01` | 10369 | 239 | 239 |
| `/2018/02` | 10368 | 229 | 229 |
| `/zz-probe-empty` | 10256 | 0 | 0 |

（`/2018` 的 3,007 与第五节里「≤2020-12-31 → 5,419 = 300+3,007+906+1,206」一致，
说明顶层节点的递归计数就是那个年份的全部照片。）

## 10. 相机 / 镜头 / 类型（2026-12-08）

探测脚本同 §9（`facets.mjs`、`facets2.mjs`），用应用自己落盘的会话。

### facets 从哪来

`SYNO.API.Info?query=all` 里**没有** `Browse.Camera` / `Browse.Lens` 这类接口；相机、镜头、
类型都来自 **`SYNO.Foto.Search.Filter list`**（版本 4，`docs/README` 叫它 facets 源）：
返回 `aperture, camera, exposure_time_group, favorite, flash, focal_length_group, folder_filter,
general_tag, geocoding, iso, item_type, lens, person, rating, time` 十五个维度。

- 选项只给 **`id` + `name`**，**不带张数**（`[{"id":180,"name":"Canon EOS R6"}, …]`）——每个选项
  的张数要自己用 `count_with_filter` 问一次。
- **镜头按相机联动是服务端做的**：同一个接口带 `camera=[180]` 再问一次，`lens` 只剩
  `[{"id":89,"name":"RF 24-70mm"}]`。带相机时 `item_type` 也会被收窄（只回有数据的类型），
  所以客户端的相机/类型下拉始终用**不带 camera 的那一次**结果，只有镜头跟着相机重取。
- `Browse.Item` 的行里**没有**相机/镜头/评分字段；`additional: ["camera","lens"]` 直接报
  `{"code":120,"errors":{"name":"additional","reason":"condition"}}`。所以「逐张核对相机」做不到，
  只能靠服务端 count 与请求参数验证。

### 可用 id、名字与张数（本库）

| 相机 id | 名字 | `camera=[id]` 的 count | 它的镜头 |
| --- | --- | --- | --- |
| 180 | Canon EOS R6 | **4,057** | RF 24-70mm (89) = 4,057 |
| 181 | X-T5 | **4,046** | XF 23mm (90) = 4,046 |
| 182 | ILCE-7M4 | **3,926** | FE 35mm F1.4 GM (78) = 3,926 |
| 183 | NIKON D5500 | **4,011** | AF-S DX 18-140mm (91) = 4,011 |
| 179 | Pixel 5 | **3,964** | 无（`camera=179` 时 `lens` 是空数组） |

五次相加 20,004 = 全部照片数，说明视频没有相机。镜头单独过滤与相机一致（每个镜头只属于一台相机）。

### 类型（`item_type`）

facets 只给两档：`[{"id":0,"name":"photo"},{"id":1,"name":"video"}]`。

| `item_type` | count | 说明 |
| --- | --- | --- |
| `[0]` | **20,004** | 照片 |
| `[1]` | **63** | 视频（行里 `type: "video"`，文件名 `VID_*.mp4`） |
| `[2]` / `[3]` | 0 | 没有连拍/实况这类额外分档 |

### 组合（用来核对 UI 的数字）

| 条件 | count |
| --- | --- |
| `camera=[180]` + `item_type=[1]` | **0**（视频没有相机 → 空结果） |
| `camera=[180]` + `lens=[89]` | 4,057（与只有相机一样） |
| `lens=[89]` + `item_type=[0]` | 4,057 |
| `camera=[180]` + `folder_filter=[10370]` | **57** |

### 评分：再确认一次

`rating=[1,2,3,4,5]` 返回 **5 行**，而每行只有 `id, filename, filesize, time, indexed_time,
owner_user_id, folder_id, type, additional`——**没有 `rating`**，`additional` 也不收 `rating`
（同 `camera` 一样报 120）。结论：过滤成立但结果无法逐张核对，**不做**（`parity.md` 写明原因）。

### 客户端怎么用

- `SynologyPhotos.facets(cameraId?)` → `{cameras, lenses, types}`（纯 id+name）；
- 每个选项一次 `count_with_filter`（相机、类型用不带其他条件的，镜头带上所选相机），
  三个并发、按会话缓存；`[facets]` 日志记下每层拿到的数量；
- 真机复测（2026-12-08，恢复 `cameraId=180` + `lensId=89` + `itemType=0` 的视图）：
  `count=4,057`、`lenses=1`；`cameraId=180` + `itemType=1`：`count=0`（空结果）；只选视频：
  `count=63`。

## 11. 视频（2026-12-08）

### 行里有哪些字段

`Browse.Item list_with_filter item_type=[1]`，`additional: ["thumbnail","resolution","orientation","video_meta"]`：

```json
{"id":261055,"filename":"VID_20260720_204209.mp4","filesize":52887,"time":1784623329,
 "type":"video","folder_id":10259,
 "additional":{
   "resolution":{"width":640,"height":480},"orientation":1,
   "thumbnail":{"sm":"ready","m":"ready","xl":"ready","preview":"broken",
                "unit_id":260839,"cache_key":"260839_1789031819"},
   "video_meta":{"duration":10000,"orientation":1,"framerate":30,
                 "resolution_x":640,"resolution_y":480,
                 "frame_bitrate":42309,"video_bitrate":38734,"audio_bitrate":0,
                 "video_codec":"h264","audio_codec":"","container_type":"mp4"}}}
```

- **时长在 `additional.video_meta.duration`，单位是毫秒**（10000 = 10 秒；与 52,887 B / 10 s
  ≈ 42 kbit/s 对得上，也等于 `frame_bitrate`）。
- `additional: ["thumbnail","duration"]` 单独要 `duration` 会被拒：
  `{"code":120,"errors":{"name":"additional","reason":"condition"}}`——只能从 `video_meta` 拿。
- 同一页的 5 个样本都是 640×480 / 10 s / 52,887 B；其中一个 `LIVE_20260320_143453.mov` 是
  实况照片的那段视频，18,474 B，`type` 同样是 `video`、同样在 `item_type=[1]` 里。
- 视频**没有相机/镜头**（§10：五个相机的张数相加正好是 20,004 = 照片数）。

### 封面：`SYNO.Foto.Thumbnail` 对视频返回的是帧

用行里的 `unit_id` + `cache_key` 发和平常一样的请求（`type=unit`），三个尺寸都是 **JPEG**：

| 尺寸 | 状态 | 字节 |
| --- | --- | --- |
| `sm` | 200 `image/jpeg` | 6,038（`ff d8 ff e0`） |
| `m` | 200 `image/jpeg` | 10,083 |
| `xl` | 200 `image/jpeg` | 31,700 |

`thumbnail.preview` 写着 `"broken"`（DSM 自己的预览没生成），但 `sm`/`m`/`xl` 都 `ready` 且可取。
所以网格和灯箱的封面**不用另开接口**，走现有缩略图缓存即可。

### 原片：`SYNO.Foto.Download` 支持 Range，能直接流

`SYNO.Foto.Download download unit_id=[260839]` 带 `Range: bytes=0-1023`：

```
206 Partial Content
content-type: video/mp4
content-range: bytes 0-1023/52887
content-disposition: inline; filename="VID_20260720_204209.mp4"
etag: "1b3b04-ce97"
```

首字节 `00 00 00 20 66 74 79 70 69 73 6f 6d` = `....ftypisom`，是完整的 mp4。
也就是说**不需要 `video_convert`**：把 `entry.cgi?...&_sid=…` 这个地址交给播放器，它会自己分段取。
（普通 `GET` 也回整段的 200，大小 = `filesize`；Range 只是播放器要的方式。）

### 客户端这层：NSH 有原生播放器

`nsh` 导出一个 `Video` 组件（`VideoProps`）：`src`、`poster`、`paused`、`muted`、`volume`、`rate`、
`repeat`、`controls`、`progressUpdateInterval`，回调 `onLoadStart/onLoad/onProgress/onError/onEnd/onBuffer`，
`ref` 上只有 `seek(seconds)`。底层就是系统的 AVPlayer / MediaPlayer，**没有 play() 这类命令**——
播与停是 `paused` 这个 prop。也没有 `Video.available()`，所以失败只能靠 `onError` 收。

于是灯箱里：`paused={!playing}` + `ref.seek()`，app 自己拿着「播没播、到哪了、多大音量」这份状态；
`onError` 时换成封面 + 「用系统播放器打开」按钮（`openUrl` 原片链接，交给系统关联程序）。

### 真机复测（2026-12-08）

- `item_type=[1]` 的 count = **63**；只选视频的视图启动后 `[perf] count = 63`。
- `[facets] all: cameras=5 lenses=4 types=2`，`types` 就是 照片 20,004 / 视频 63（§10）。
- 原片 Range 请求 206、`video/mp4`、`content-range: bytes 0-1023/52887`（见上）。

## 12. 打包成双击就能开的 Windows 应用（2026-12-08）

### 用哪个命令

`nsh build` 只把 TSX 编译成 QuickJS 字节码（`.nsh/out`），**不是**独立应用。独立应用是
**`nsh package`**：

```bash
nsh package --target windows --out dist --icon icon.png --name SynPhoNeo
```

它把预编译的 Windows runner 拷成 `<name>.exe`（图标嵌进 exe）、bundle 放在旁边的 `nsh/` 里，
再压一份 `<name>.zip`。目标机器上不需要 NSH、Node 或 Rust。仓库里的 `scripts/package.sh`
的 Windows 分支就是这几行；`dist/` 已进 `.gitignore`。

| 产物 | 大小 |
| --- | --- |
| `dist/SynPhoNeo/SynPhoNeo.exe` | **27,215,360 B**（26 MB，release runner） |
| `dist/SynPhoNeo/nsh/`（bundle + app.json + capabilities.json + icon.ico） | 206 KB |
| 整个 `dist/SynPhoNeo/` | **27 MB** |
| `dist/SynPhoNeo.zip` | **12 MB** |

（`nsh package` 顺带写了个 `dist/SynPhoNeo.iss`，但机器上没有 Inno Setup，所以没有安装包——
要它的话 `winget install JRSoftware.InnoSetup` 再打一次。双击 exe 已经够用。）

### 没有控制台窗口的依据

runner 是 Windows 的 **GUI 子系统**程序，不是控制台程序：

```python
# PE 头：e_lfanew 在 0x3c，PE 签名后 24 字节是 OptionalHeader，
# Subsystem 在 OptionalHeader + 68
open('SynPhoNeo.exe','rb').read() → subsystem = 2   # 2 = IMAGE_SUBSYSTEM_WINDOWS_GUI
```

`2` 就是 GUI（控制台是 `3`）。双击只出窗口；日志走 `process.logFile`，也就是数据目录里的
`logs\app.log`（滚动日志），不靠终端读。

### 干净环境里的启动（没有 NSH 在 PATH 里）

用 `env -i` 给出一个只有 `C:\Windows\system32` 的 PATH、自己的 `APPDATA` / `LOCALAPPDATA` /
`USERPROFILE`，然后直接跑 exe（不是 `nsh run`）。下面引的日志是当时的原样记录，那时代应用 id
还是占位的 `com.example.synphoneo`；现在数据目录叫 `io.github.lsj5031.synphoneo`：

1. **第一次启动，任何地方都没有配置**：窗口标题 `SynPhoNeo`（PowerShell
   `Get-Process SynPhoNeo | Select MainWindowTitle`），日志里
   （当时代码的）`[config] no file in %APPDATA%\com.example.synphoneo/nas.config.json ; …` 与
   `[config] none yet: asking for the address and account` —— 停在「填 NAS 地址」的表单上。
2. **数据目录里有配置和会话**（就是表单写的那份文件）：直接进网格，日志里
   `[perf] count 23ms=240`、`[perf] first-page 23ms rows=12 total=12`、
   `[perf] first-thumb 232ms`、`[grid] anchor=0 row=1`。数字来自 127.0.0.1 上的打桩 NAS
   （真库一张没要）。
3. 数据目录就是 `%APPDATA%\io.github.lsj5031.synphoneo`（换 `APPDATA` 就换了数据目录，验证因此不会
   碰用户自己的文件）：`nas.config.json`、`session`、`session.key`、`view.json`、`storage.json`、
   `cache/`、`logs/app.log`。

### 旧配置的迁移

开发运行时（`nsh run .`）日志：

```
[config] migrated D:/…/client-nsh/nas.config.json → C:/…/com.example.synphoneo/nas.config.json
```

（那一行的目标目录是当时的占位 id；现在是 `io.github.lsj5031.synphoneo`。旧的 id 目录在升级时
由 `src/upgrade.ts` 整体复制过来，读权限来自 `nsh.json` 的
`${homeDir}/AppData/Roaming/com.example.synphoneo`。）

新位置写的是 `{url, account, pageSize}`（原文件里的空 `password` 不带过去），旧文件原样留着；
会话、缓存、`view.json` 都没动。

打包后的应用读不到 exe 旁边的配置：`fs` 只授予 `${pluginDir}` 与 `${dataDir}`，而
`"${pluginDir}/../nas.config.json"` 这种写法会让整段 `fs` 能力被判无效（`capabilities.json` 里
`fs.read` 变成 `[]`），所以没有采用——新装的机器第一次启动直接用表单填，不依赖旧文件。

### 窗口大小与位置

`<Window id="main" … restoreBounds>` 让平台按窗口 id 记住位置。跑完一次后数据目录里的
`storage.json`：

```json
{"nsh.window:main":"{\"mode\":\"normal\",\"bounds\":{\"origin\":{\"x\":177.0,\"y\":142.0},\"size\":{\"width\":1282.0,\"height\":890.0}}}"}
```

（1282×890 是 1280×860 的内容区加窗口边框。）下次启动从这里恢复。

## 13. 相册：列表有，相册里的照片没有（2026-12-09 复探）

> **这一节 13.3 / 13.4 的结论是错的，已由 §14 纠正**：相册内容一直有接口，我们只是把
> `album_id` 发成了 JSON 数组。相册列表（13.1）与封面（13.2）的部分仍然有效。

上一轮（§2 表格）只测了 `album_id` 作为**筛选参数**被忽略，结论写成「相册维度做不了」。这一轮把相册本身
当对象又探了一次，结论更细：**相册能列出来，列不出里面有什么**。

### 13.1 列表

`SYNO.Foto.Browse.Album` v5 `list`，参数 `offset=0&limit=100&additional=["thumbnail"]` →
`success: true`，`data.list` 里 **3 个相册**（本账号）。每行的字段：

```
additional, cant_migrate_condition, condition, create_time, end_time, freeze_album,
id, item_count, name, owner_user_id, passphrase, shared, sort_by, sort_direction,
start_time, temporary_shared, type, version
```

- `item_count` 是 NAS 自己数好的（199 / 8 / 779），不需要客户端再 `count`。
- `type` 这三个都是 `"normal"`；条件相册在本库没有，`ConditionAlbum get` 回 `{list: []}`。
- `additional.thumbnail` = `{cache_key, m, preview, sm, unit_id, xl}`，和照片的缩略图字段同形
  （`preview` 在这三个上是 `"broken"`，不影响 `m` / `xl`）。
- 行里带 `passphrase`（共享相册的密码）——**客户端不读、不存、不显示这个字段**。

### 13.2 相册封面

封面走**照片同一个缩略图接口**，`type=unit` 而不是 `type=album`：

| URL 形状 | 结果 |
| --- | --- |
| `SYNO.Foto.Thumbnail get &id=<cover unit_id>&cache_key=…&type=unit&size=m` | **HTTP 200 `image/jpeg`**，65,355 B，2,035 ms（冷） |
| 同上 `size=xl` | HTTP 200 `image/jpeg`，956,492 B，119 ms |
| 同上 `type=album`（两种 size） | **HTTP 404 `text/html`** —— 这个拼写在这台 DSM 上不存在 |

### 13.3 相册内的照片：没有方法

对 v1…v5 逐个试，返回值只有两类：成功但是元数据、或者「方法不存在」：

| 调用 | v1–v5 结果 |
| --- | --- |
| `Browse.Album list_item` | **103 接口方法不存在**（每个版本都是） |
| `Browse.NormalAlbum list_item` | **103** |
| `Browse.ConditionAlbum list_item` | **103** |
| `Browse.Album get` | 成功，`data.list` 里就是 13.1 的那一行（没有 item 列表） |
| `Browse.NormalAlbum get` | 同上 |
| `Browse.ConditionAlbum get` | 成功，`{list: []}` |

再试把相册当筛选条件（`Browse.Item count_with_filter`，全库 **87,733**）：

| 参数 | count | 判定 |
| --- | --- | --- |
| `album_filter=[8]` | 87,733 | 静默忽略 |
| `album=[8]` | 87,733 | 静默忽略 |
| `id=[8]` | 87,733 | 静默忽略（`id` 在这条路径上是照片 id，不是相册 id） |
| `album_id=[8]` | 请求 20 s 超时，未再试 | 前三种足以判定忽略；`Browse.Timeline` 的 `get_with_filter` 也同样忽略 |

`SYNO.API.Info query=all` 里与相册有关的只有 `Browse.Album`(5)、`Browse.NormalAlbum`(4)、
`Browse.ConditionAlbum`(4)，**没有任何 item 级的相册接口**。

### 13.4 结论

- 相册视图：**能做**——名字、张数、封面都是真数据（`album-<id>` / `album-cover-<id>`）。
- 点进相册看照片：**做不了**——没有「列相册内容」的方法，筛选参数也被忽略。客户端因此不画假网格，
  明说原因，并给一个「在 NAS 网页版里打开」的出路。
- 要真做相册内浏览，只能等 DSM 侧出现对应方法，或者改由网关去抓网页版接口（不在这一轮范围）。

## 14. 相册内的照片：`album_id` 用标量（2026-12-08 复现，纠正 §13）

### 14.1 错在哪

§13 把「列不出相册内容」归因于 DSM 没有方法。真正的原因是**参数拼写**：`album_id` 必须是
**标量**（`album_id=8`）。发成 JSON 数组 `album_id=[8]` 时 NAS 直接回 **120**（`errors.name =
"album_id"`），`album_ids=[8]` / `album=[8]` 则回 200 但**静默忽略**（返回整库 87,733 行）。
上一轮只看到「整库」和「103」，就写成了「不支持」。

### 14.2 证据来源

**我们自己的网页版没有相册内浏览**，所以没有可照抄的组件：

- `web/src/App.tsx:104-112`：只有两个视图，`timeline` 与 `folder`（各一个 `RetainedView`），
  没有 album 视图。
- `web/src/api/client.ts:173-282`：端点只有 `/api/{facets,buckets,items,count,folders,exif,thumb,original,video}`，
  没有相册条目端点。
- `web/src/features/filters/ChipBar.tsx:32`：相册只是一个**筛选维度**；选中后
  `gateway/src/officialFilter.ts:83-90`（D31）以 400 拒绝，从不发往 NAS。

请求形状的证据来自**官方 Synology Photos 网页客户端**的抓包记录
（[cirrusphotos/SYNOLOGY_PHOTOS_API.md](https://github.com/finia2NA/cirrusphotos/blob/main/docs/SYNOLOGY_PHOTOS_API.md)，
Synology Photos 1.9.1-10928，2026-10-06，`albumsoverviewandopening.har`）：打开相册走
`Browse.Item list` + 标量 `album_id`，不是 timeline 接口。这台机器上的复现见 14.3–14.4。

### 14.3 请求（真机，2026-12-08）

```
POST {nas}/webapi/entry.cgi?_sid=<sid>
Content-Type: application/x-www-form-urlencoded
User-Agent: SynPhoNeo-Native

api=SYNO.Foto.Browse.Item
version=7
method=list
album_id=8                     ← 标量，不能是 [8]
offset=0
limit=2
sort_by=takentime
sort_direction=desc
additional=["thumbnail","resolution","orientation","video_meta"]
```

`sort_by` / `sort_direction` / `additional` 与时间线完全一样；`additional` 至少要 `thumbnail`，
否则行里没有 `unit_id` / `cache_key`，缩略图无从取。

### 14.4 返回（HTTP 200）

```json
{"success":true,"data":{"list":[
  {"id":237465,"filename":"IMG_20260713_133834_1.MOV","type":"video","time":1783949914,
   "folder_id":...,"additional":{"resolution":{"width":1920,"height":1080},
   "thumbnail":{"unit_id":237465,"cache_key":"237465_1783909236",
                "sm":"ready","m":"ready","xl":"ready"}}}
]}}
```

- 行字段与时间线同一套：`id` / `filename` / `type` / `time` / `folder_id` / `additional`。
- **缩略图取 `additional.thumbnail.unit_id`（不是行 `id`）+ `cache_key`**，照 §8 拼
  `SYNO.Foto.Thumbnail get &type=unit`。首张的 `size=xl` 实测 **HTTP 200 `image/jpeg`，599,621 B**。
- 张数用 `method=count` + 同一个标量 `album_id`：**199**（相册行的 `item_count` 也是 199；
  整库是 87,733）。`count_with_filter` 带 `album_id` 返回的是 107,800，不是相册数，别用。
- 分页：`offset=195&limit=10` → 4 行（199 张的尾巴），`offset=500` → `list: []`。

### 14.5 各拼写对照（v7，`Browse.Item`）

| 参数 | 结果 |
| --- | --- |
| `album_id=8`（标量）+ `count` | 200，`count: 199` ✅ |
| `album_id=8`（标量）+ `list` | 200，只回相册里的行 ✅ |
| `album_id=[8]` | **120**，`errors.name = "album_id"` |
| `album_ids=[8]` | 200，整库（静默忽略） |
| `album=[8]` | 200，整库（静默忽略） |
| `Browse.Album/NormalAlbum/ConditionAlbum list_item` v1–v5 | **103**，方法不存在（`Album` 的 maxVersion 就是 5） |
| `Browse.Album get` + `additional=["item"]` | 120，这个 additional 不被接受 |
| `GET /photo/`、`/photo/webapi/entry.cgi` | 404 / 403（nginx）——这台 NAS 的网页版不在这个路径，抓不到它的 bundle |

### 14.6 差异与没做的

- **排序**：客户端固定 `takentime desc`；相册行自带 `sort_by` / `sort_direction`（现在都是
  `"default"`），没读，所以相册内自定义排序不会跟官方一致。
- **封面**：仍是 `type=unit` 取相册行的 `additional.thumbnail`（§13.2；`type=album` 是 404）。
- **密码 / 共享相册**：相册行有 `passphrase`、`shared`、`temporary_shared` 字段。官方 API
  文档说共享相册要带 `passphrase`；这台机器上 3 个相册都是 `shared: false`、`passphrase: ""`，
  **没有验证过**，客户端也不读、不存这个字段。
- **条件相册**：库里没有实例，`list_item` 也不存在，未验证。
- **相册内的月份与年份轴靠“往前读”**：没有按月的桶可用（`count_with_filter` 带 `album_id` 会被丢掉，
  见 §15），所以月份段与年份轴由已读到的行算出（`src/timeline.ts` 的 `sectionsOfItems`），
  跳到某个月只能一页页往前读到它（`readAlbumUntil`）。筛选在相册里仍然做不到，原因见 §15。
- **`web/` 与 gateway 没改**：D31 仍然按 400 拒绝 `albumIds`，本轮只改 nsh 客户端。

## 15. 相册 + 筛选：`album_id` 被丢掉（2026-12-09 真机）

### 15.1 结论

`Browse.Item` 的 `count_with_filter` / `list_with_filter` **同时**带 `album_id` 和筛选参数时，
筛选生效、**`album_id` 被静默忽略**：回来的是整库按该筛选的结果，不是相册里的结果。

### 15.2 证据（同一会话，2026-12-09，相册 8 = 199 张，整库 87,733）

| 请求 | 结果 |
| --- | --- |
| `count album_id=8`（基准） | 200，count **199** |
| `count_with_filter album_id=8 + camera=[174]` | 200，count **4,258** |
| `count_with_filter camera=[174]`（对照，无相册） | 200，count **4,258** ← 两个数相同 |
| `count_with_filter album_id=8 + time=[相册最新一天]` | 200，count **12**（对照：整库同日 **4**） |
| `count_with_filter album_id=8 + folder_filter=[7106]` | 200，count **277** |
| `count_with_filter album_id=8 + item_type=[1]` | 200，count **6,885** |
| `list_with_filter album_id=8 + time=[相册最新一天] limit=5` | 200，行的 `id` = 261117/261100/…；相册最新一行的 `id` 是 237465，**不在相册里** |
| `count album_id=8 + camera`（不带 filter 的方法） | 200，count **199** —— 这个方法本来就不看筛选（对照：`count` + time 也回 87,733），不能用来判断 |

要点：带筛选时相册约束消失；非筛选方法（`count`/`list`）则完全忽略筛选。两种拼法**没有一种**
能同时做到「只在相册里」和「按筛选收窄」。

### 15.3 试过的其它形状

- 把筛选放进 JSON：`general_filter={"camera":[174]}`、`filter={"camera":[174]}` —— 与
  `camera=[174]` 同样，`album_id` 不再起约束作用（返回整库数）。
- `Search.Search`（关键词那条路）：它只认自己的参数，没有相册维度；相册里不开放关键词。

### 15.4 客户端怎么做

- 相册界面**不显示筛选行**（`place.kind === "albums"` 时隐藏），标题旁一句「相册里不能筛选」。
- 相册的列表**只来自** `Browse.Item list` + 标量 `album_id`，永远不回落到时间线的 `pages`。
- 筛选在切地点时保留：从相册回到时间线/文件夹，原来的相机、日期、标签、关键词都还在。

## 16. 排序：`sort_by` 认哪几个（2026-12-10 真机）

`Browse.Item list`，`album_id=8`（199 张），`offset=0&limit=4`，只换 `sort_by` / `sort_direction`：

| `sort_by` | `asc` / `desc` | 结果 |
| --- | --- | --- |
| `takentime` | 都认 | `asc` 首行 `L1220136.JPG`@1732029148；`desc` 首行 `IMG_20260713_133834_1.MOV`@1783949914 |
| `filename` | 都认 | `asc` 首行 `IMG_20241119_151812.JPG`；`desc` 首行 `L1220233.JPG` |
| `size` / `mtime` / `create_time` / `default` | — | **120**，`errors: {name: "sort_by", reason: "condition"}` |

所以客户端只给四种（拍摄时间 新↔旧、文件名 A↔Z），`src/sort.ts` 是唯一一张表；
库与相册用同一对参数（`Browse.Item list` 与 `list_with_filter` 都吃）。

## 17. 共享相册的口令，与条件相册（2026-12-10 真机）

探测脚本是临时的（`probe-albums*.mjs`，没有进仓库），用应用自己落盘的会话，一行地址、账号、sid、did
都不打出来。口令的值也不写进本文档：下面只说「口令正确 / 口令不对」。

### 17.1 列表里怎么分辨

`Browse.Album list`（v5）的行字段与 §13.1 一样，这一轮真正用到的是 `shared`、`passphrase`、
`temporary_shared`、`type`、`condition`。本账号的 3 个相册：

| id | 名字 | `item_count` | `shared` | `passphrase` | `type` |
| --- | --- | --- | --- | --- | --- |
| 8 | Big Fur and Little Fur | 199 | **true** | **非空** | `normal` |
| 7 | v | 8 | false | `""` | `normal` |
| 1 | Z5 selected | 779 | false | `""` | `normal` |

（§14.6 当时记的是「三个都是 `shared: false`」；2026-12-10 复查时 id 8 已经是 `shared: true` 且带口令。
以本节为准。）

### 17.2 本人账号打开共享相册：不问口令

| 请求 | 结果 |
| --- | --- |
| `Browse.Item list album_id=8`（不带口令） | 200，**199 行**，首行 `id=237465` |
| `Browse.Item count album_id=8` | 200，`count: 199` |
| `Browse.Item list album_id=8 passphrase=…` | **120**，`errors.reason = "Bad parameters. album id and passphrase both set are not allowed."` |

也就是说：相册的所有者用自己的会话打开它，NAS 不要求口令；`album_id` 与 `passphrase`
**不能同时出现**，带了就是 120。

### 17.3 共享路径：`passphrase` 单独出现

对方从分享链接进来时，没有 `album_id`，只有口令。实测（同一个会话，同一个相册 8）：

| 请求 | 结果 |
| --- | --- |
| `Browse.Item list passphrase=<正确>` `offset=0&limit=2` | 200，2 行，**与 `album_id=8` 同一批行**（首行同为 `id=237465`，字段同形：`id/filename/type/time/folder_id/additional.thumbnail.unit_id/cache_key`） |
| `Browse.Item count passphrase=<正确>` | 200，`count: 199` |
| `Browse.Item list passphrase=<正确> + sort_by=takentime desc` | 200，首行 `IMG_20260713_133834_1.MOV`（与 §16 一致） |
| `Browse.Item list passphrase=<正确> + sort_by=filename asc` | 200，首行 `IMG_20241119_151812.JPG`（同上） |
| `Browse.Item list passphrase=<正确> offset=197&limit=5` | 200，**2 行**（199 张的尾巴，分页与 `album_id` 一样） |
| `Browse.Item list passphrase=<正确> + 多一个字符` | **610** |
| `Browse.Item count passphrase=<正确> + 多一个字符` | **610** |
| `Browse.Item count passphrase=`（空串） | 200，`count: 87,734` —— **空口令被当成「整库」**，不是错误 |
| `Browse.Album get id=8`（不带口令） | 200，`{list: []}`（空数组，不是错误） |
| `Browse.Album get id=8 passphrase=<正确>` | 200，就是 17.1 的那一行 |
| `Browse.Album get id=8 passphrase=<不对>` | **610** |
| `Browse.Album get id=8 passphrase=<正确>` 的 `additional=["share"]` | 120（`additional` 只认 `thumbnail`） |

要点：

- **口令对不对只看 610**：对与不对是同一个码，没有「需要口令」的单独码，也没有文案。
- **空口令绝不能发**：它会静默变成整库（87,734 行），比报错危险。
- 口令路径下排页、排序、分页、缩略图字段与 `album_id` 路径完全一致，所以客户端只换参数、不换界面。
- `SYNO.Foto.Sharing.Passphrase`（v1）在 `API.Info` 里有，但 `check` 方法回 **103**，没有可用的校验方法；
  客户端不依赖它。
- 列表行把这个相册的口令**明文给本人**（`passphrase` 字段）。客户端**不读、不存、不用**这个字段：
  一用就再也不会问人，而分享给别人靠的正是这一步。

### 17.4 条件相册：这台机器上没有

| 请求 | 结果 |
| --- | --- |
| `Browse.ConditionAlbum list`（v4） | 200，`{list: []}` |
| `Browse.ConditionAlbum get id=1` | 200，`{list: []}` |
| `Browse.NormalAlbum list`（v4） | **103**（方法不存在） |
| `Browse.Album list` 的每一行 | `type: "normal"`，`condition: {}`，`cant_migrate_condition: {}` |

`SYNO.Foto.Browse.ConditionAlbum` 存在（1–4），但这台 NAS 上一个条件相册都没有，所以
**「条件相册在列表里长什么样、`album_id` 能不能读它的内容」没有实测答案**，不能当已验证。
按现有证据只能确定：它在 `Browse.Album list` 里与普通相册并列（同一套字段），因此客户端的列表
不用为它另做一块。

### 17.5 客户端怎么接（这一轮）

- `src/synology.ts`：`albums()` 读行里的 `shared`；`albumPage(…, passphrase?)` 在有口令时发
  `passphrase=<口令>`、**不发** `album_id`；610 单独成一个 `PassphraseError`，不与别的错误混。
- `src/library.tsx`：列表卡片上给 `shared` 的相册一个「共享」小标；打开时先照常发 `album_id`，
  **只有 NAS 回 610 才**在相册自己的面上出现一个口令框（不是弹窗），错了就在框下说一句、保留已输入的
  内容；对了照常取第一页。口令只存在这个窗口的内存里（按相册 id），不写 `view.json`、不进会话快照、
  不进日志；关掉窗口就没了。
- 条件相册：与普通相册走同一个入口和同一个网格。NAS 若对某个相册回了它读不了的码（除 610 以外的
  带码错误），界面显示相册为空的状态，而不是一个用户没有办法处理的错误。
