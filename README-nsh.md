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
nsh test client-nsh      # 单元测试 + 一条用假 NAS 路由跑的端到端测试
```

## 填配置

复制模板，填上自己的 NAS：

```bash
cd client-nsh
cp nas.config.example.json nas.config.json
```

```json
{
  "url": "http://192.168.1.10:5000",
  "account": "your-dsm-account",
  "password": "your-dsm-password",
  "otp": "123456",
  "pageSize": 120
}
```

- `url`：带协议和端口，`http://…:5000` 或 `https://…:5001`。
- `otp`：可省略；账号开了两步验证就先登录一次拿码填进来（目前不做交互式 OTP 输入）。
- `pageSize`：可省略，默认 120。

`nas.config.json` 已经在 `client-nsh/.gitignore` 里，仓库里只有 `nas.config.example.json`
的占位值。程序不会打印配置内容，报错只带路径。

## Windows 上的坑

- **能力声明是硬门槛**：NSH 的文件系统访问永远要显式声明，即使是独立应用。`nsh.json` 里：
  - `capabilities.fs.read: ["${pluginDir}"]` 才能读应用目录下的 `nas.config.json`；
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

- 配置：`client-nsh/nas.config.json`，gitignore，报错只提路径不提内容。
- 列表 + 缩略图网格：`SYNO.Foto.Browse.Item` 分页（默认 120/页），原生 `List` + 复用
  单元格，滚动到 80% 自动取下一页，不会一次拉几万张。
- 全屏查看：点任意一张铺满窗口，`←`/`→` 切换（并预取相邻一张的 xl 缩略图），`Esc` 退出。
- 深浅色：跟随系统（`colorScheme()` 读到 `light`，shadcn-nsh 主题层据此切 light/dark 调色板）。

没做的（按约定不在这一段范围内）：上传、相册管理、搜索/筛选、视频播放、时间线分组、
文件夹视图、共享空间切换。都还是只读。

## 下次该做什么

1. 用真 NAS 补上首屏数字，并和 Web 版做同机对比（这是这次唯一缺的硬指标）。
2. 缩略图缓存：真机上每次启动都会重下首屏（DSM 不给缓存头）。可以自己在磁盘上按
   `unit_id + cache_key` 存一份，或加一层本地代理。
3. 首屏还可以更快：先只拉 40 张上屏，再在后台补到 120；`List` 的 `estimatedItemSize`
   已按列宽算好，滚动时不用再估。
4. 分页失败重试与断线提示现在只有一行红字，值得做成可重试的错误态。
5. 真要分发的话：`nsh package --target windows` 打一个 exe + 安装包（未做，未签名）。
