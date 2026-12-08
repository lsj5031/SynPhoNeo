# SynPhoNeo NSH 客户端

同一件事（只读、快速浏览 Synology Photos）的原生客户端版本，界面用
[Native Shell (NSH)](https://nsh.dev/) 写：Windows 上是原生 Win32 窗口 + Direct2D，
样式层是 [shadcn-nsh](https://shadcn-nsh.aning.dev/)。

代码在 `client-nsh/`，和原来的 Web 版（`web/` + `gateway/`）完全分开，互不影响。
分支 `nsh-client`，未推远端。

## 可行性验证结论

先按顺序验证了三件事，都通过了：

| 验证项 | 结果 |
| --- | --- |
| NSH 能装在这台 Windows 上 | ✅ 机器上原本是 0.6.1，`nsh update` 升到 0.8.1（仓库当前最新稳定版） |
| 能起一个真实窗口 | ✅ `nsh run client-nsh` 打开原生窗口（进程 `nsh-windows-host.exe`，标题 SynPhoNeo），不是 WebView、不是 Electron |
| 能加载 shadcn-nsh 组件 | ✅ `npx shadcn-nsh@0.16.1 init/add` 把源码拷进项目，`Button` / `Card` / `Skeleton` 在窗口里正常渲染 |

过程中卡住过的四件事，都解决了，记在这里免得再踩：

1. **`nsh add` 在 0.6.1 里不存在**（0.8.1 才有）。NSH 文档给的两条安装路径里，走
   `npx shadcn-nsh@latest init` 把源码拷进项目这条，在 0.6.1 上也能用。
2. **shadcn-nsh 需要新 NSH**：0.13/0.16 的组件用了 `nsh/base` 的 `busy`、`expanded`
   等属性，0.6.1 的类型没有，`nsh check` 直接报一串错。升到 0.8.1 + shadcn-nsh 0.16.1
   后类型全过。shadcn-nsh 0.16.x 官方要求就是 NSH v0.8.1。
3. **`nsh update` 报 Access denied**：运行中的 `nsh.exe` / `nsh-windows-host.exe` 锁着
   自己的二进制。先关掉 `nsh run`，再 `nsh update`。
4. **NSH 的 `fileURLToPath` 在 Windows 上留了前导斜杠**（`/D:/...`），`fs` 打不开。
   `src/config.ts` 里自己做了转换。

结论：NSH 这条路在 Windows 上能走通，所以继续做了竖切；没有换成 Electron/Tauri/Web。

## 跑起来

前置：`nsh` 0.8.1 在 PATH 上（`nsh --version`）。

```bash
cd client-nsh
nsh run            # 开发模式，真实窗口，改代码热重载
```

其它命令（在仓库根目录执行）：

```bash
nsh check client-nsh     # 类型检查
nsh test client-nsh      # 全部测试（打桩 NAS，154 条）
client-nsh/scripts/accept.sh                   # 一条命令：check + test + out/junit.xml
ACCEPT_SHOTS=1 client-nsh/scripts/accept.sh    # 再顺带重拍真实窗口截图
```

测试用的是 `test/fixtures/` 里的假 NAS（四个端点的正常/401/402/406/119 响应），
不连真机、不需要凭据；覆盖哪些路径见 [`client-nsh/docs/parity.md`](client-nsh/docs/parity.md)。

`client-nsh/nsh.lock` 跟着仓库走，不忽略：它钉住 `nsh` 自己解下来的依赖版本，别人（和 CI）
`nsh check` 出来的东西才和这里一致。改 `nsh.json` 的依赖后再跑一次 `nsh add` 更新它即可。

## 打包成双击就能开的应用

不想开终端的人，给一个独立应用：

```bash
cd client-nsh
bash scripts/package-windows.sh   # = nsh package --target windows --out dist --icon icon.png --name SynPhoNeo
```

产物在 `client-nsh/dist/SynPhoNeo/SynPhoNeo.exe`（目录 27 MB，`dist/SynPhoNeo.zip` 12 MB）：
预编译的 Windows runner + bundle，目标机器上不需要 NSH / Node / Rust；exe 是 Windows 的 **GUI 子系统**
程序（PE `Subsystem = 2`），双击只出窗口、没有控制台。`dist/` 是构建产物，不进仓库。
安装步骤见 [`client-nsh/docs/install.md`](client-nsh/docs/install.md)，核实依据（干净环境里怎么跑、
窗口标题、PE 头）见 `client-nsh/docs/api-probe.md` 第十二节。

## 填配置

**用打包好的应用**：第一次双击会停在表单上，填 NAS 地址（`http://…:5000`）与账号即可，
存到 `%APPDATA%\com.example.synphoneo\nas.config.json`，密码仍然在后面的登录框里输。

**从源码跑**：复制模板，填上自己的 NAS：

```bash
cd client-nsh
cp nas.config.example.json nas.config.json
```

（老的 `client-nsh/nas.config.json` 会在下一次启动时被读一次、复制到数据目录（旧文件不删）。

```json
{
  "url": "http://192.168.1.10:5000",
  "account": "your-dsm-account",
  "pageSize": 120,
  "cacheBytes": 2147483648
}
```

- `url`：带协议和端口，`http://…:5000` 或 `https://…:5001`。
- `account`：DSM 账号。**密码不写在这里**：启动后由登录框输入，只用内存里的那一份换 sid。
- `pageSize`：可省略，默认 120。
- `cacheBytes`：缩略图磁盘缓存的上限（字节），可省略，默认 **2 GiB**；调小就按最近访问淘汰，
  屏幕上那一屏永远不淘汰。缓存目录是 `%APPDATA%\com.example.synphoneo\cache\`；同一账号重新登录不清它，
  换成另一个账号（地址或账号变了）时清空，新账号的格子不会拿到旧账号的图。

`nas.config.json` 已经在 `client-nsh/.gitignore` 里，仓库里只有 `nas.config.example.json`
的占位值。程序不会打印配置内容，报错只带路径。

## 登录与会话（照搬 Web 版）

认证这层没有自己发明，是从网关原样搬过来的：

- **参数顺序**：`SYNO.API.Auth` v6 `login`，`account, passwd, format=sid`，再拼 extras，
  没有 `session` 参数（`gateway/src/dsm/client.ts` 的 `authLogin`）。
- **did 换取**：没有 did 时发 `enable_device_token=yes + device_name=SynPhoNeo`；有 did 时
  发 `device_id + device_name`，不会带 `otp_code`。只有“带 did 被 403 且用户已经输了码”这一
  种情况才重试一次（`enable_device_token=yes + otp_code`），不重试第二次。
- **错误码**：`gateway/src/errors.ts` 的文案表原样落地（400 账号或密码不对、401 账号停用、
  402 无 Photos 权限、403 需要两步验证码、404 验证码不对、406 强制两步验证、407 IP 被封），
  未知码返回 502 + “登录失败，请稍后重试”。
- **会话失效**：NAS 返回 119 就抛 `SessionExpiredError`，**不静默重登**（网关也不做），界面弹
  回密码框让用户自己登。区别只是网关给浏览器 401，客户端直接换 UI。
- **落盘**：`gateway/src/sessions.ts` 的做法——AES-256-GCM，`iv(12) ‖ 密文 ‖ tag`，
  key = `sha256("synphoneo-session-store:" + secret)`，临时文件写完再 rename。滑动 24 小时，
  did 存 30 天。

和原实现的差异（都只因为“客户端”这个形态）：

1. **存放位置**：网关存在进程内存 + `SESSION_STORE_FILE` + did cookie；客户端只有一份 entry，
   存在用户数据目录（`process.dataDir`；这台机器上是
   `C:\Users\<用户>\AppData\Roaming\com.example.synphoneo`，卸载重装、换容器都不会清）。
2. **密钥**：网关的 secret 来自配置；客户端没有可下发 secret 的地方，首次运行随机生成一个存在
   `session.key` 旁边。这挡住的是“随手 grep 到 sid”，不是一个真正的保险箱——能读 `session.key`
   的程序也能读快照，和网关自己那个文件的信任级别一样。
3. **406 也当“要验证码”**：Web 端的弹窗只认 403，但 406 的文案本身就是“请填验证码”，客户端
   两种都展开输入框。
4. **心跳是新增的（唯一新增）**：调最轻的 `SYNO.Foto.UserInfo` v1 `me` 观察 DSM 什么时候回收空闲会话，
   间隔是自适应的 **5 → 10 → 20 → 40 分钟**（封顶 40，尽量少唤醒 NAS）；会话失效就回退一级并把
   「能撑住的上限」写进 `nas.config.json` 的 `keepAliveMinutes`，下次启动直接用；网络失败不是会话失效，
   按 **1 → 2 → 5 → 15 分钟**退避，恢复后只补探一次；机器睡醒只补探一次。
   每次结果一行追加到 `${dataDir}/heartbeat.log`（`… ok` / `… expired` / `… offline` / `… relogin ok`），
   节奏则记在 `[perf] keepalive …` 行里。
5. **密码进系统密钥库**：DSM 密码存进 macOS Keychain / Windows Credential Manager / Linux Secret Service /
   Android Keystore（`nsh-secure-storage`），条目的 key 是 `dsm-password:` + 地址账号的 sha256；
   sid/did 仍在会话文件里。会话被回收时用这份密码**静默重登一次**（`[perf] relogin`），失败才在底部
   出一条非模态提示条「重新登录」。密钥库不可用（Linux 没 keyring、库锁着）不崩，退回每次启动输密码，
   表单下有一行原因。细节与真机验证见 `docs/credentials.md`。

**登录页**是三个可见字段加一个可选列表（`src/auth.tsx`）：

- **NAS 地址**（`id:login-url`）、**登录账号**（`id:login-account`）、**DSM 密码**（`id:password-input`）。
  地址和账号一进来就能填，密码只在密码阶段出现。
- **选择账号**（`id:login-account-picker`）展开本机记住过的 `url + account` 列表（`id:login-recent-<i>`），
  点一条就把地址和账号填回去，密码仍然要输。最多 8 条、新的在前、同一对地址+账号不重复，
  末尾固定一条「使用另一个账号」（`id:login-other-account`）清空两个框。
- 这份列表存在 `nas.config.json` 的 `recentAccounts: { url, account }[]` 里——**只有这两个字段**，
  密码一个字都不写(`src/config.ts` 的 `withRecentAccount` / `recentAccountsOf` / `MAX_RECENT_ACCOUNTS`）。
  登录成功才记一条（`id:password-submit` 成功之后）；存不下来（比如测试环境没有数据目录）只打一行
  `error [config] save recent account failed`，不影响进网格。
- **记住这台 NAS 的密码**（`id:remember-password`，role=checkbox）就是这个账号的密码进系统密钥库的开关：
  勾着才存，取消勾选就把密钥库里那条删掉（`docs/credentials.md`）。切换账号表单共用同一个勾选和同一份
  密钥库条目。
- 登录中按钮变「登录中…」并禁用（`busy`），重试（`id:login-retry`）、切换并登录（`id:switch-submit`）、
  刷新（`id:refresh`）同理，按住不放或连点都只会发一次。

**真 NAS 上的验证（2026-12-08）：登录与首屏已通。** 用户自己在真机上完成了密码（和需要时的 6 位码）
登录，落盘的会话随后被直接复用：`session` 文件 323 B、解密成功、sid 与 did 都在，`UserInfo me` 返回成功
（这就是重启时应用发的那一发），所以“重启免密码”成立——靠的是 sid，不是密码。库总数 20,067，首页
120 张中位 222 ms，第一张 xl 缩略图 67 ms／78 KB。数字见 `docs/perf.md` 第五节。

时间线的数据面也在这台真机上核对过：`Browse.Timeline get` 一次返回 190 个 chunk / 3,082 天 / 合计 20,067
（正好等于 count，没有未标注日期的照片，920–1,416 ms）；`Browse.Item list` 在 offset 0 / 120 / 9,960 / 19,947
各拉一页，每页 120 张、拍摄时间严格倒序、没有缺失 `time` 的行，最后一页落在 2017-01-02…2017-05-16。
`list` **没有**按月/按日聚合的参数，所以月份分布走 `Browse.Timeline`，客户端自己按月求和。数字见
`docs/perf.md` 第六节。

筛选与搜索的维度也在这台真机上逐个试过（`client-nsh/docs/api-probe.md` 是完整记录）：日期区间
（2023-01 → 334）、文件夹递归（`/2017` → 300）、相机（佳能 → 4,057）、评分、类型都**真的过滤**；
`time_start`/`time_end` 两个标量写法被静默忽略；相册的 `album_id` 也被静默忽略，相册**列表**能拿到
（名字、`item_count`、封面缩略图，本库 3 个），但没有任何方法列出相册**里面**的照片（`list_item` 错误 103，
`album_filter`/`album`/`id` 全部静默忽略）——所以相册只做列表，不做相册内网格；标签与人物维度存在但本库没有数据；关键词走
`SYNO.Foto.Search.Search`，能用但慢（count 2.9–4.7 s）。

还没验证的：`did` 真正免掉验证码这一步需要再输一次密码才能观察（配方里带 did 的登录依然要 `passwd`，
`did` 只免 OTP），所以留作待验证；时间线的 sticky 条与拖动、灯箱、错误重试也还没在真机窗口里人工走过
（自动测试跑的是打桩数据）。

**心跳与 DSM 空闲回收：仍未在真 NAS 上观察到回收点。** 保活现在是自适应阶梯（见上），并且会话失效时
会用密钥库里的密码静默重登，所以「多久被回收」不再决定要不要输密码；但 DSM 到底在哪个空闲点回收，
要在真 NAS 上开窗口至少 40–80 分钟，看 `heartbeat.log` 里有没有 `ok` 一路到 `keepalive ok step=40m`，
以及有没有 `expired`。功率/硬盘休眠的收益也还没在真 NAS 上量。

## 截图

真实 Windows 窗口、打桩数据（`ACCEPT_SHOTS=1 client-nsh/scripts/accept.sh` 重拍）。
假 NAS 不提供缩略图，所以网格里的格子是空的——布局和数字是真的。

| 登录 | 验证码 |
| --- | --- |
| ![登录](client-nsh/docs/screenshots/login.png) | ![验证码](client-nsh/docs/screenshots/otp.png) |

| 时间线（月份条 + 右侧时间轴） | 全屏 |
| --- | --- |
| ![时间线](client-nsh/docs/screenshots/grid.png) | ![全屏](client-nsh/docs/screenshots/viewer.png) |

| 切换账号入口（右上角，鼠标悬停） | 切换账号表单 |
| --- | --- |
| ![切换账号入口](client-nsh/docs/screenshots/switch-entry.png) | ![切换账号表单](client-nsh/docs/screenshots/switch-account.png) |

登录页现在长这样：三个字段 + 选账号的列表 + 记住密码的勾选。

| 登录页三字段 | 选择账号 |
| --- | --- |
| ![登录页](client-nsh/docs/screenshots/login-fields.png) | ![选择账号](client-nsh/docs/screenshots/login-account-picker.png) |

**所有可点元素只有一套状态**，从 `src/pressable.tsx` 出来（`components/ui/button.tsx` 的 `Button`、
`src/icons.tsx` 的 `IconButton`、文件夹行、照片格、登录页的账号行与勾选框都落在它上面）：

| 状态 | 取值 |
| --- | --- |
| rest | 基色（主按钮是 accent，次按钮是 card，其余透明） |
| hover | `color-mix(基色 93%, 前景色)` |
| pressed | `color-mix(基色 86%, 前景色)` + `scale(0.98)` |
| focus（仅键盘） | 2 pt 内描边，`outlineOffset: -2` |
| selected | accent 实底（按下去还会再深一层，所以「选中」和「按下」不像） |
| disabled / busy | 不透明度 0.45，不吃指针、不吃键盘、不出手型 |

过渡 120 ms，只动颜色、透明度和那 0.98 的缩放——不动任何布局属性，所以按下去不会把邻居挤走。
命中区不足 32 pt 的小按钮（24 pt 的图标按钮）靠 `hitSlop` 补到 32（`src/feedback.ts` 的
`MIN_HIT` / `TOUCH_SLOP`），不改它们自己的高度。

| 六态对照（8 行控件 × 6 列） |
| --- |
| ![六态](client-nsh/docs/screenshots/button-matrix.png) |

时间轴右侧的年份段是唯一不走 `Pressable` 的可点元素：它们是拖拽把手（`onStartShouldSetResponder`），
但悬停/按下/焦点用的是同一组 `hoverLook` / `pressLook` / `focusLook`，颜色和上面表里一致。

按下态在真实窗口里长什么样，是在按钮真的被按住时拍的（`pressed-real.png`）：主按钮比 rest 深一档、
整体缩 2%，其余像素不动。这张不是 `nsh test` 的截图拿到的——测试的每一步都要等前一步结束，
`longPress` 结束前截不到图——而是另一个进程用 `PrintWindow` 连续拍窗口、再从这串帧里挑出按住的那几帧
（按钮区均值 170,206,92 对 rest 的 195,235,104）。

| 真实按住 |
| --- |
| ![按住](client-nsh/docs/screenshots/pressed-real.png) |

中文在这一屏里的样子（`text-cn.png`）：搜索框、月份条「2026 年 8 月」、类型面板的「照片 · 18,333」、
顶栏的图标按钮（清缓存 / 三档密度）都在同一张里。图标另存了 256 与 64 两张预览。

| 中文 | 图标 256 | 图标 64 |
| --- | --- | --- |
| ![中文](client-nsh/docs/screenshots/text-cn.png) | ![图标 256](client-nsh/docs/screenshots/icon-new-256.png) | ![图标 64](client-nsh/docs/screenshots/icon-new-64.png) |

## 图标、字体与界面图标

**应用图标**是一卷横向 35mm 胶片：`client-nsh/icon.svg` 是源文件（512 视框，底色 `#14505F` →
`#0C3742` 的线性渐变，`#EAF6F7` 圆角片基，上下各六个齿孔、中间三个片窗，片窗与齿孔全是 `#0C3742`）。
`scripts/make-icon.py` 读这份 SVG 的矩形、圆角与渐变逐条填出来，不另画一份：8 倍超采样后按面积平均
缩小，所以 16 像素上片基不糊也不发灰。它写出 `icons/icon-{1024…16}.png`、`icon.png`（1024，
`nsh package --icon` 用的那份）和 `icon.ico`（16/32/48 是 DIB 条目，256 是 PNG 条目）。

四处都是同一套：`nsh.json` 的 `"icon": "icon.png"` 管 `nsh run`；`nsh package --icon icon.png`
管 exe。`nsh package` 只会把那张 PNG 缩成一张嵌进去，所以打包后 `scripts/embed-icon.py` 用
`BeginUpdateResource` 把 exe 的图标组改写成 `icon.svg` 直接渲染的 16/32/48/64/128/256，
`scripts/zip-dist.py` 再把 zip 重打一遍（`scripts/package-windows.sh` 里依次做）。

校验（逐像素）：`ExtractAssociatedIcon(SynPhoNeo.exe)` 取出的 32×32 与 `icons/icon-32.png`
**0 像素不同**；打包应用窗口的 `GCLP_HICON` 64×64 与 `icons/icon-64.png` 也 **0 像素不同**。
`nsh run` 那个窗口的图标是开发宿主自己把 `icon.png` 缩出来的（宿主进程的类图标），与
`icons/icon-64.png` 差 599/4096 像素、最大 41，全在齿孔和片基的 1px 边上：片窗内部 0 像素差 >8，
三个片窗中心完全相同（`#0C3742`）。

**字体**按平台显式给：`src/typography.ts` 里一套 `"Segoe UI", "Microsoft YaHei", "PingFang SC",
sans-serif`，数字/等宽是 `Consolas, ui-monospace, "Microsoft YaHei", monospace`。NSH 的 `fontFamily`
是逐 Text 的、不继承，所以三档字级也在这里：标题 17/600、正文 13/400、辅助 11/410，行高 1.45（25/19/16）。
`components/ui/button.tsx` 的 `buttonLabel` 和输入框也走这套栈——按钮上的中文因此不是靠平台猜。

**界面图标**用 lucide 的路径数据（`lib/ui/icons.tsx`，本项目补了 Play/Pause/Volume2/VolumeX/Trash2/三档密度）
在 `Canvas` 上画，颜色读主题 token，大小 16pt，外面套 32pt 的 `IconButton`（`src/icons.tsx`）。
换掉的是：搜索（放大镜）、清缓存（垃圾桶）、密度（三格 / 四格 / 一格）、文件夹展开箭头、
灯箱左右箭头、播放/暂停、静音/取消静音、关闭（×）。图标不是文字节点，所以测试按
`label:` 断言这些按钮（`test/video.test.tsx`）。

## 文档

- [`docs/parity.md`](client-nsh/docs/parity.md)：和 Web 版逐项对齐，含可判定的验收标准。
- [`docs/api-probe.md`](client-nsh/docs/api-probe.md)：真机上的筛选/搜索维度探测（参数名、是否真过滤、为什么做不了）。
- [`docs/perf.md`](client-nsh/docs/perf.md)：`--trace` 量出来的性能基线（标明打桩还是真机）。
- [`docs/credentials.md`](client-nsh/docs/credentials.md)：密码在系统密钥库里的位置、什么时候写/删、不可用时的降级，以及 Windows Credential Manager 的三条真机证据。
- [`docs/real-nas-smoke.md`](client-nsh/docs/real-nas-smoke.md)：真 NAS 冒烟清单与判成功标准。
- [`docs/references.md`](client-nsh/docs/references.md)：参考实现与许可分档。
- [`AGENTS.md`](client-nsh/AGENTS.md)：改动前必读的硬规矩。

## Windows 上的坑

- **能力声明是硬门槛**：NSH 的文件系统访问永远要显式声明，即使是独立应用。`nsh.json` 里：
  - `capabilities.fs.read: ["${pluginDir}"]` 才能读应用目录下的 `nas.config.json`，
    `fs.read/write: ["${dataDir}"]` 才能读写会话快照与心跳日志；
  - `capabilities.network.hosts: ["*"]` 才能连用户自己的 NAS（地址是运行期才知道的，只能放开所有主机；这也意味着这个应用不该拿去跑不受信任的包）；
  - `capabilities.windows` / `capabilities.application` 不声明会警告“窗口/应用未授权”。
  - 没声明 `capabilities` 时网络是放开的，但 `fs` 仍然会被拒——这点文档里容易漏看。
- **`fileURLToPath` 的 Windows 路径**：见上，`file:///D:/x` 会变成 `/D:/x`。
- **`warn: Tokens(...) is not supported on this platform and is ignored`**：shadcn-nsh 的
  `theme.json` 里有 `cssVars`，Windows 后端会忽略它们并打这条警告。不影响显示——颜色由
  shadcn-nsh 自己的主题层（`lib/ui`）解析，不是走 cssVars。
- **HTTPS 自签名证书**：NSH 的 `fetch` 没有“忽略证书”的开关。要么 NAS 走 `http://`，
  要么给 NAS 装一张本机信任的证书，否则请求会失败。
- **热重载 + `capabilities.windows.max`**：改成 1 之后，热重载时旧窗口还占着名额，
  会看到 “windows are open already: the window does not open”。关掉重开即可。
- **图片缓存看 NAS 的响应头**：DSM 的缩略图响应没有 `Cache-Control` / `Last-Modified`，
  所以 NSH 不会把图片当作“新鲜”，每次启动都要重新请求一遍（数字见下）。原 Web 版是网关
  自己补了 `immutable` 头才有缓存，客户端这边没有这层代理。

## 实测数字

测量口径：这台 Windows 机器（mercury），应用内 `[perf]` 日志的时间戳，从模块开始执行算起。

| 指标 | 冷启动（图片磁盘缓存清空） | 第二次启动 |
| --- | --- | --- |
| 登录 + 总数（20,000 张） | 6 ms | 5 ms |
| 首页 120 张的列表 | 7 ms | 9 ms |
| 第一张缩略图显示（`onLoad`） | 289 ms | 277 ms |

**真 NAS 上的冷/热对比（2026-12-08，现成会话，`nsh run`）**：冷启动（图片缓存清空）42 次
缩略图请求、2.0 MB；首张从 7,991 ms 降到 **807 ms**（三次 807 / 819 / 834 ms），因为首屏不再
等 `Browse.Timeline`——第一页 120 张先到就先画，月份随后替换。热启动 0 次请求、首张 **837 ms**
（原来是 1,081 ms）。当天第一次跑、NAS 自己的元数据也冷时首张是 3.8 s（`count` 单独就要
3.4 s），这一段是 DSM 的查询时间。逐项数字见
[`client-nsh/docs/perf.md`](client-nsh/docs/perf.md) 第九、十节。

**这两组数字是对着本机假 NAS 测的，不是真 NAS。** 假 NAS 在本机 `127.0.0.1`，每次缩略图
请求故意加 18–35 ms 延迟，返回 640×480 PNG，共 20,000 条记录。它能说明客户端这条链路
（登录 → 列表 → 解码 → 上屏）的量级，**不能**代表 DSM 磁盘和网络上的真实首屏时间。

- **真 NAS 上的首屏时间：没测。** 这台机器上没有可用的 NAS 凭据，我也没有把任何地址或
  账号写进仓库。
- **原 Web 版 vs 这个客户端的对比：没测。** 要比就得把 Web 版（gateway + web）在本机
  跑起来对着同一份数据测，这次没做。

想自己补这两个数：填好 `nas.config.json` 后 `nsh run`，日志里的
`[perf] login` / `[perf] login+count` / `[perf] first-page` / `[perf] first-thumb`
就是对应时间；Web 版用它的 `pnpm` 脚本测同一批照片即可。

## 这一条竖切做到了哪

- 配置：`client-nsh/nas.config.json`，gitignore，报错只提路径不提内容；不含密码。
- 登录：密码 → （403/406）验证码 → sid + did，中文界面；会话加密存在用户数据目录，重启免密；
  密码存系统密钥库（不可用时退回输密码并说明原因）；保活阶梯 5/10/20/40 分钟；会话失效先静默重登，
  失败才出非模态提示条。
- 时间线：照片按拍摄月份分节（`2026 年 8 月`），没有拍摄日期的进最后的「未知日期」；顶部只有一条
  sticky 月份条，跨月时随滚动换字；右侧是按张数比例分配长度的年份时间轴，拖动时显示落到的月份、松手
  跳到那个月的第一张。
- 列表 + 缩略图网格：`SYNO.Foto.Browse.Item` 分页（默认 120/页），自己写的虚拟滚动只建视口 ±3 行的
  格子，滚动到哪就取哪一页，不会一次拉几万张（20,067 张滚到底再回顶不空白、不跳位，见
  `test/timeline.test.tsx`）。
- 筛选与搜索：顶部一条筛选栏，日期区间、文件夹、标签、相机、镜头、类型可以叠（真机上是 AND，
  count 与时间线的桶一起重算），再加一个关键词框（独占，单独走 `Search.Search`，输入即显示“搜索中…”）。
  相机 / 镜头 / 类型的选项来自 `SYNO.Foto.Search.Filter list`，每项后面是它的张数（每项一次
  `count_with_filter`）；选了相机后镜头下拉只剩这台相机用过的镜头（NAS 自己收窄，真机 4 个 → 1 个）。
  选项与张数第一次拉完就写进 `%APPDATA%\com.example.synphoneo\facets.json`（带 NAS 指纹与时间戳），
  下次打开面板**先读盘再后台刷新**，右下角写「清单 N 分钟前」。默认按张数降序、可切按名称；相机按品牌
  分组（`Canon` / `FUJIFILM` / …）；超过 8 个折叠成「更多（+N）」；面板里有搜索框；选中的那项永远置顶。
  规则写在 `client-nsh/specs/synphoneo-filters.md`。
  每个生效的条件在栏下有一枚标记，点一下就单独清掉；条件组合出 0 张时写「没有符合条件的照片」并给一个
  「清空所有条件」。选中的条件也写进 `view.json`，重启还在（以前只在滚动过之后才写，选完就退出会丢）。
  评分与人物不做（响应里没有评分字段、本库没有人物数据），理由在 `docs/api-probe.md` 第五、十节。
- 相册：顶栏「时间线 / 相册 / 文件夹」三个视图。相册视图列出 NAS 报的相册——封面、名字、张数
  （`Browse.Album list`，封面就用照片的缩略图接口，`type=unit`）。点进去只能看到它自己：这台 DSM
  没有「列出相册内照片」的方法，页面直接写清楚原因，并给一个「在 NAS 网页版里打开」。
  探测记录（含 v1–v5 逐个方法的结果）见 `docs/api-probe.md` 第十三节。
- 文件夹视图：顶栏「文件夹」在网格左侧打开一棵树，层级缩进、可展开折叠，每个节点右边是它的照片数
  （用 `folder_filter` 递归数，与选中后在网格看到的总数一致：真机 `/2017` = 300）。树是懒加载的
  （一次一层），默认只展开第一个有照片的年份，不会一打开就全展开；点节点右侧网格换成该文件夹，
  日期/标签条件保留叠加，顶栏显示「文件夹：/2017」可一键清除；空文件夹置灰写「空文件夹」；
  `Browse.Folder` 报错就在树里写原因，不静默变成空列表。选中的文件夹会被记住（`view.json` 里带路径）。
  探测记录见 `docs/api-probe.md` 第九节。
- 全屏查看：点任意一张铺满窗口，`←`/`→` 切换，`Esc` 退出。图走磁盘缓存里的 `xl` 缩略图，
  上一次看过的直接命中；没命中的先把网格已有的 `m` 铺上去、角上写「大图载入中…」，到了再换，**不出现黑屏**。
  相邻两张（±1）在打开时一起排队预取，切过去通常已经在了。滚轮缩放（1–5 倍）、放大后拖拽平移、
  双击回 1:1（再双击回到 2 倍）。取不到大图时在画面中间写原因并给一个「打开原图」，不是一个空框。
  底部默认只有「信息」和「打开原图」：相机 · 镜头 · 光圈 · 快门 · ISO · 尺寸收在「信息」里（`I` 键或点一下，
  默认收起），路径与尺寸同样在里面。原图走 `SYNO.Foto.Download` 的链接、交给系统程序打开，打不开就在窗口里说
  一句，不静默。
- 视频：网格里视频格右上角有一个时长角标（`video_meta.duration`，10 秒写 `0:10`；照片格没有）。
  点开进灯箱，用 NSH 自己的 `Video`（系统的 AVPlayer / MediaPlayer）播原片——`SYNO.Foto.Download`
  支持 Range，播放器自己分段取，不用另转码；`paused` 起步，不自动播放，下面一行是播放/暂停、
  进度条（`0:03 / 0:10`）、±10 秒、静音，以及一个「打开原图」（交给系统关联程序）。
  这台机器解不了那段码时（`onError`），就换成封面 + 一句「用系统播放器打开」和一个真能打开的按钮。
  封面不用另开接口：`SYNO.Foto.Thumbnail` 对视频返回的就是帧图（sm 6 KB / m 10 KB / xl 32 KB）。
  探测记录见 `docs/api-probe.md` 第十一节。
- 网格密度：顶栏三档（目标格宽 120 / 168 / 240 pt），切换后刚才在看的那张仍在第一行；图标按钮都有悬浮
  提示（「缩略图小 / 中 / 大」），第一次用也不需要猜。
- 缩略图磁盘缓存：键是 `unit_id` + 尺寸 + DSM 的 `cache_key`，存 `%APPDATA%\com.example.synphoneo\cache\`
  （两级分片，临时文件 + rename 原子写入，截断的图丢弃重下）；默认 2 GiB、按最近访问淘汰，
  屏幕上那一屏不淘汰；清空在「设置」里（`齿轮`），日常工具栏不出现。**第二次启动缩略图请求为 0**。
- 记住上次视图：`view.json` 现在写到 **version 2**——密度、筛选条件、滚到哪个月的第几张，加上**视图**
  （时间线/相册）与**筛选面板排序**；关掉再开原样回来，version 1 的旧文件也照样读得进来（缺的字段取默认）。
  位置在 `%APPDATA%\com.example.synphoneo\view.json`（与会话同目录）。照片被删了（筛选后总数变小）也能恢复筛选，
  退回该月第一张而不是白屏。
- 切换账号：顶栏右上角「切换账号」→ 回到登录表单，底部提示条「已退出登录 · 5 秒内可撤销」，撤销即恢复会话
  （为此 NAS 侧的 `logout` 推迟到这 5 秒之后，不是立刻发）；窗口之外的部分同下：删会话文件（sid 与 did 一起清）、
  删月份结构与上次视图，回到**可编辑**的「NAS 地址 + 账号 + 密码」表单（地址与账号预填旧值）；
  改完直接登进另一个账号，不用重启、不用删应用数据目录。会话过期（NAS 答 119）也落在这张表单上。
  跟旧账号绑定的月份条、缩略图缓存按新账号重建；切回旧账号可以重新全量计数（不报错）。
- 键盘优先：网格方向键选中（选中格有描边）+ `Enter` 打开、`Home`/`End`、`PageUp`/`PageDown`、`/` 跳到搜索、
  `Ctrl+K` 命令面板（跳月份、切视图、切密度、开筛选、清筛选、打开选中照片、重连 NAS、设置、快捷键；↑↓ 选、
  `Enter` 执行）、`?` 快捷键清单、`Esc` 只退一层（命令面板 → 设置 → 帮助 → 灯箱 → 相册详情 → 筛选面板）。
  灯箱里 `+`/`-`/`0` 缩放与复位、`I` 信息。清单就是 `src/commands.tsx` 的 `SHORTCUTS`，界面里 `?` 看的也是它。
- 按意图找：工具栏「跳到 2026-11」直接输年月（`2026` 也行）跳过去，没有那个月会直说；标题写清当前子集
  （`全部照片 · 240 张`、`Canon EOS R6 · 60 张`、`文件夹：/2026/家庭照片 · 12 张`）。
- 先落定再同步：换筛选后网格立刻清空并画出第一页（临时月份），总数与真实月份桶在后台补齐，不等 `count`。
- 撤销而不是确认：清空筛选与切账号都只给 5 秒提示条 +「撤销」，没有「确定吗？」对话框；清缓存不可逆，
  提示条给的是「再取一次」（字节删了就回不来，不假装能撤销）。
- 空/错/加载一个样：所有边缘状态走同一个 `Notice`（标题 + 原因 + 一个动作）；长名字单行中间省略、悬浮显全名。
- 深浅色：跟随系统（`colorScheme()` 读到 `light`，shadcn-nsh 主题层据此切 light/dark 调色板）。

没做的（按约定不在这一段范围内）：上传、相册管理、相册内浏览（NAS 没有这个方法，见 `docs/api-probe.md` 第十三节）、
评分筛选与人物筛选（前者响应里没有评分字段、无法核对结果，后者本库没有人数据；
`docs/api-probe.md` 第十节）。共享空间也做不了——
不是漏了，是 DSM 的 `Browse.Item` 根本没有空间参数（`space`/`shared`/`space=1` 全被忽略），
共享空间是另一族 `SYNO.FotoTeam.*` 接口，本账号对它返回 801（见 `docs/api-probe.md` 第六节）。
都还是只读。

## 下次该做什么

1. 真 NAS 上把 TOTP 和“重启免密码”跑一遍（需要用户自己输入 6 位码），并补上首屏数字。
2. 视频播放还没人在真机上看过（只核对了 63 张与 Range 206）：需要有人点开一个视频，确认
   Win32 那台机器能解 h264、进度条随播放走、Esc 关掉后声音停。
3. 首屏还可以更快：先只拉 40 张上屏，再在后台补到 120；`List` 的 `estimatedItemSize`
   已按列宽算好，滚动时不用再估。
4. 分页失败重试与断线提示现在只有一行红字，值得做成可重试的错误态。
5. 分发已经能双击了（`scripts/package-windows.sh` → `dist/SynPhoNeo.zip`）；还缺安装包：
   `nsh package --format msix` 或 `winget install JRSoftware.InnoSetup` 后用 `dist/SynPhoNeo.iss`，
   两者都还没有签名（SmartScreen 会提示）。
