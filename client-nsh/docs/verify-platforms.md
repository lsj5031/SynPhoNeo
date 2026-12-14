# 检查下载的包（macOS 和 Linux）

三个平台的 zip 由 GitHub Actions 打（`.github/workflows/release.yml`），挂在
[Releases](../../../releases) 上。Windows 的包做过打包、登录和网格；macOS 和 Linux 的包是 CI
打出来的，还没在真机上跑过。拿到 zip 后按这份清单走一遍，哪条没过就按第 4 节贴回来。

| 系统 | 下载 | 启动 |
| --- | --- | --- |
| macOS 14+，Apple silicon | `Synphoneo-macos-arm64.zip` | 解压后打开 `SynPhoNeo.app`；第一次要右键 → 打开 |
| Linux，x86_64 | `SynPhoNeo-linux-x64.zip` | 解压后运行 `SynPhoNeo/SynPhoNeo` |
| Windows 10/11，64-bit（已验） | `SynPhoNeo-windows.zip` | 解压后双击 `SynPhoNeo.exe` |

Linux 的包要 GTK 4.14 或更高版本、Pango、WebKitGTK 6.0（`.deb` 里是 `libgtk-4-1`、
`libwebkitgtk-6.0-4`）。macOS 的包是 ad hoc 签名，没有公证，所以第一次必须右键 → 打开。

数据目录（密码不在里面）：

- macOS `~/Library/Application Support/io.github.lsj5031.synphoneo/`
- Linux `~/.local/share/io.github.lsj5031.synphoneo/`（`$XDG_DATA_HOME` 有值就跟着它）

## 1. 清单

| # | 做什么 | 通过时看到什么 |
| --- | --- | --- |
| 1 | 启动应用 | 窗口标题 `SynPhoNeo`，出来登录表单（NAS 地址、账号）。没有控制台窗口，没有崩溃或空白窗口。 |
| 2 | 填地址、账号，按「保存并连接」，再输密码（开了两步验证就输 6 位码） | 直接进时间线，最新的照片在最上面。 |
| 3 | 输密码之前确认「记住这台 NAS 的密码」勾着 | 登录成功后，系统密钥库里多一条：macOS 打开「钥匙串访问」，搜 `nsh-secure-storage`；Linux 打开「密码和密钥」(Seahorse)，同样搜 `nsh-secure-storage`。 |
| 4 | 完全退出应用，再启动一次，**不输密码** | 直接进照片网格。日志里可能有一行 `[perf] relogin`；没有密码框就是通过。 |
| 5 | 滚动网格 | 照片一张张出现，缩略图不空白；滚回同一处时不再重新加载。 |
| 6 | 点开一张照片，按 `←` `→`，再按 `Esc` | 大图、文件名、拍摄信息都在；翻页正常；`Esc` 回到网格。 |
| 7 | （可选）在「设置」里看数据目录 | 显示的是上面那个路径。 |

第 3 条查不到条目、但第 4 条过了，也算通过：行为能证明密码存住了。第 4 条要你重新输密码，
就是没存住，把下一节的东西贴回来。

## 2. 失败时贴什么

- 系统：macOS 跑 `sw_vers; uname -m`；Linux 跑 `uname -a; cat /etc/os-release`。
- 用的哪个 zip，大小多少（`ls -l` 那个文件）。
- 应用日志末尾 50 行：

  ```bash
  tail -50 "$HOME/Library/Application Support/io.github.lsj5031.synphoneo/logs/app.log"   # macOS
  tail -50 "$HOME/.local/share/io.github.lsj5031.synphoneo/logs/app.log"                  # Linux
  ```

  日志里没有密码，可以直接贴。
- 没过的是第几条，以及屏幕上的原文（中文照抄）。

## 3. 自己重新打一个包（可选）

CI 打的包和本地打的是同一个脚本，`--target` 指定平台：

```bash
cd client-nsh
bash scripts/package.sh --target macos   # 或 linux
```

产物还是 `client-nsh/dist/SynPhoNeo.zip`，顶层一个 `SynPhoNeo.app` 或 `SynPhoNeo/` 目录。
