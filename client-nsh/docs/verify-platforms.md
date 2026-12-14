# 在 macOS 和 Linux 上验证（2026-12-14）

Windows 上已经打包、登录、看过网格；macOS 和 Linux 一次都没跑过。这份清单补的就是这两块：
每条写清做什么、通过时看到什么。哪条没过，按第 5 节贴回来。

## 1. 准备

- nsh 在 PATH 里：`nsh --version`（写这份时是 0.9.0）。
- macOS 14 或更高版本；Linux 要 GTK 4.14 或更高版本、Pango、WebKitGTK 6.0。
- 仓库进到 `client-nsh/`；和一个能打开 Synology Photos 的 DSM 账号（读权限就够）。
- 知道 NAS 地址：`https://<地址>:5001`，或者明文 `http://<地址>:5000`。

## 2. 打包

```bash
cd client-nsh
bash scripts/package.sh
```

最后一行是 zip 的路径和大小。`dist/` 每次先清空，所以里面只有这一次的产物：

| 系统 | 产物 | 大小参考 |
| --- | --- | --- |
| macOS | `dist/SynPhoNeo.app`、`dist/SynPhoNeo.zip` | 几十 MB |
| Linux | `dist/SynPhoNeo/`（可执行文件 `SynPhoNeo`、`nsh/`、`.desktop`、图标）、`dist/SynPhoNeo.zip` | 几十 MB |
| Windows（已验） | `dist/SynPhoNeo/SynPhoNeo.exe`、`dist/SynPhoNeo.zip` | 27 MB / 12 MB |

`dist/` 不进仓库，打包脚本也不会留下安装包。

## 3. 打开

macOS：

```bash
unzip -q dist/SynPhoNeo.zip -d /tmp/spn
open /tmp/spn/SynPhoNeo.app
```

第一次要**右键 → 打开**：`.app` 是 ad hoc 签名，没有公证，双击会被 Gatekeeper 挡住。

Linux：

```bash
unzip -q dist/SynPhoNeo.zip -d /tmp/spn
/tmp/spn/SynPhoNeo/SynPhoNeo
```

数据目录（密码不在里面）：

- macOS `~/Library/Application Support/io.github.lsj5031.synphoneo/`
- Linux `~/.local/share/io.github.lsj5031.synphoneo/`（`$XDG_DATA_HOME` 有值就跟着它）

## 4. 清单

| # | 做什么 | 通过时看到什么 |
| --- | --- | --- |
| 1 | 启动应用 | 窗口标题 `SynPhoNeo`，出来登录表单（NAS 地址、账号）。没有控制台窗口，没有崩溃或空白窗口。 |
| 2 | 填地址、账号，按「保存并连接」，再输密码（开了两步验证就输 6 位码） | 直接进时间线，最新的照片在最上面。 |
| 3 | 输密码之前确认「记住这台 NAS 的密码」勾着 | 登录成功后，系统密钥库里多一条：macOS 打开「钥匙串访问」，搜 `nsh-secure-storage`；Linux 打开「密码和密钥」(Seahorse)，同样搜 `nsh-secure-storage`。 |
| 4 | 完全退出应用，再启动一次，**不输密码** | 直接进照片网格。日志里可能有一行 `[perf] relogin`；没有密码框就是通过。 |
| 5 | 滚动网格 | 照片一张张出现，缩略图不空白；滚回同一处时不再重新加载。 |
| 6 | 点开一张照片，按 `←` `→`，再按 `Esc` | 大图、文件名、拍摄信息都在；翻页正常；`Esc` 回到网格。 |
| 7 | （可选）在「设置」里看数据目录 | 显示的是第 3 节那个路径。 |

第 3 条查不到条目、但第 4 条过了，也算通过：行为能证明密码存住了。第 4 条要你重新输密码，
就是没存住，把第 5 节的东西贴回来。

## 5. 失败时贴什么

- 系统：macOS 跑 `sw_vers`；Linux 跑 `uname -a; lsb_release -a`（没有就 `cat /etc/os-release`）。
- `nsh --version`。
- `bash scripts/package.sh` 的完整输出，从第一行到最后一个 `→` 行。
- 应用日志末尾 50 行：

  ```bash
  tail -50 "$HOME/Library/Application Support/io.github.lsj5031.synphoneo/logs/app.log"   # macOS
  tail -50 "$HOME/.local/share/io.github.lsj5031.synphoneo/logs/app.log"                  # Linux
  ```

  日志里没有密码，可以直接贴。
- 没过的是第几条，以及屏幕上的原文（中文照抄）。
