# 装到 Windows 上（不用终端）

## 1. 拿到产物

`bash scripts/package.sh` 按当前系统打包，会在 `client-nsh/dist/` 下生成一个 zip 和解开的目录
（macOS 和 Linux 的打包与验证见 `docs/verify-platforms.md`）：

```
client-nsh/dist/SynPhoNeo/SynPhoNeo.exe    ← 运行时 + 应用都在这个目录里
client-nsh/dist/SynPhoNeo.zip              ← 同样的目录压成一个包，发给别人用这个
```

不需要装 NSH、Node 或 Rust：`SynPhoNeo.exe` 旁边就是它要的全部文件，双击就能开窗。
大小：`SynPhoNeo/` 目录 **30 MB**（exe 自己 30 MB），`SynPhoNeo.zip` **13 MB**，发人用 zip。
（`dist/` 是构建产物，不进仓库；图标已经嵌进 exe，窗口标题就叫 SynPhoNeo。脚本每次先清空
`dist/`，只留这一次的产物，也不会写安装包。）

## 2. 第一次双击

双击 `SynPhoNeo/SynPhoNeo.exe`。窗口会先停在一个小表单上，填两样：

1. **NAS 地址**：写主机名就行（例如 `nas.local`），不写协议时走 `https://…:5001`；
   要用 DSM 的明文端口，就把 `http://192.168.1.10:5000` 整个写出来，登录时会先让你确认一次
   「密码会以明文在网络上传输」；
2. **登录账号**（DSM 用户名，不是密码）。

点 **「保存并连接」**。这两项会写进
`%APPDATA%\io.github.lsj5031.synphoneo\nas.config.json`，**密码不在这里**，下一步才输。

## 3. 输密码（和网页版一样）

表单之后就是登录框：输密码，账号开了两步验证的话再输 6 位码（应用会自动带上已保存的设备令牌，
通常省掉验证码；30 天后令牌失效，需要重新验证。密码仍然要输）。进去就是时间线网格。

## 4. 以后

再双击同一个 `SynPhoNeo.exe` 就直接进库：窗口大小和位置会记住（平台按窗口 id `main` 保存），
上次的密度、筛选、看到哪一张也在 `%APPDATA%\io.github.lsj5031.synphoneo\view.json` 里。
换 NAS 或换账号：把 `nas.config.json` 删掉再启动，表单会再出现一次。

在项目目录里用 `nsh run .` 跑过的人：老的 `client-nsh/nas.config.json` 会在下一次开发启动时被读一次、
复制到上面那个数据目录（旧文件原样留着，不删），不用手抄。
打包版没有项目目录可继承，第一次启动一律用表单填一次。

## 4.1 从占位 id 的旧版本升级

应用 id 以前是占位的 `com.example.synphoneo`，现在叫 `io.github.lsj5031.synphoneo`，数据目录
随之换了名字。装着旧版的机器第一次开新版时，会把旧目录
`%APPDATA%\com.example.synphoneo` 里的配置、会话、视图等复制到新目录（缩略图缓存不复制，会重建），
**旧目录原样留着**，复制失败可以从那里找回。日志里有一行
`[upgrade] copied N files from … to …`。

系统密钥库里的密码按 app id 分开存，所以升级后第一次启动如果会话已过期，要再输一次密码；
之前保存的旧条目不会被删，只是不再读取。

## 5. 它没有控制台窗口

打包出来的 runner 是 Windows 的 GUI 子系统程序（PE 头 `Subsystem = 2, IMAGE_SUBSYSTEM_WINDOWS_GUI`），
双击只开窗口，不会弹出黑色控制台；日志写在数据目录里的滚动日志 `logs\app.log`（`process.logFile`），
不靠终端也能查。核实依据（PE 头怎么读、干净环境怎么跑、窗口标题怎么查）见 `docs/api-probe.md` 第十二节。
