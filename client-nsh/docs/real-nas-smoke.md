# 真 NAS 冒烟清单

打桩测试证明不了「真 NAS 上能用」：TOTP 的码只有你的认证器有，会话能活多久要看 DSM 的
Logout timer。这份清单是唯一能把 `docs/parity.md` 里的「已做未验证」升级成「已做并验证」的步骤。
全程约 15 分钟，需要你在窗口里输两次密码、一次 6 位码。

## 0. 准备

- 装好 `nsh`（`nsh --version` 有输出即可，0.10.0 起）。
- 知道 NAS 地址（带 `http://` 或 `https://` 和端口）与 DSM 账号。
- 账号开了两步验证的话，手机上的认证器能用。

## 1. 填配置

在 `client-nsh/` 下复制模板，只填两行：

```bash
cd client-nsh
cp nas.config.example.json nas.config.json
```

```json
{ "url": "https://你的NAS:5001", "account": "你的账号", "pageSize": 120 }
```

**不要**把密码写进去，也不要提交这个文件（`.gitignore` 已忽略）。地址、账号、did、sid
一律不进仓库、不进日志——日志里只会出现会话目录路径。

## 2. 跑起来

```bash
nsh run            # 真实 Win32 窗口
```

窗口打开后应该看到：标题 `SynPhoNeo`、一行账号、一个「DSM 密码」输入框。

## 3. 第一次登录（含验证码）

1. 输 DSM 密码，点「登录」或回车。
2. 如果账号没开两步验证 → 直接进网格，跳第 4 步。
3. 如果开了 → 界面出现「需要两步验证码」和「6 位验证码」输入框；
   输认证器里的 6 位码，点「验证」。
4. 期望：网格出现，顶部显示「120 / N 张」，缩略图一张张出来。

终端里应当有（`nsh run` 的输出；打包版里只有 `[perf]` 开头的行）：

```
[perf] count <ms>ms=<N>
[perf] first-page <ms>ms rows=120 total=<N>
[perf] first-thumb <ms>ms
```

设备令牌有没有拿到，看第 4 步：下次启动还问验证码就是没拿到。

## 4. 免密码重启

关掉窗口，再 `nsh run` 一次。

- 期望：**不问密码、不问验证码**，直接进网格；日志第一行是 `[perf] auth <ms>ms (resumed)`，
  有月份缓存时紧跟一行 `[perf] months-cache <ms>ms total=<N> months=<M> age=<x>m`。
- 这一步是 `/api 登录` 之外最关键的：它证明会话文件在用户数据目录里被读到并解密成功。

## 5. 保活（要等 5 分钟，然后越来越稀）

放着别动，5 分钟后 `%APPDATA%\io.github.lsj5031.synphoneo\heartbeat.log` 末尾多一行：

```
<ISO 时间> ok
```

间隔是 5 → 10 → 20 → 40 分钟（成功后逐级拉长，封顶 40），终端里对应一行
`[perf] keepalive ok step=10m wait=10m offline=0`。看到 `<ISO> expired` 说明 DSM 在这个空闲点
回收了会话，紧接着应该有一行 `[perf] relogin <ms>`（静默重登成功，界面不动），以及一条
`[perf] keepalive expired step=… wait=…`（降了一级）。看到 `<ISO> relogin failed` 才是真的要人介入：
底部会出现非模态提示条。

顺带看两件事：`nas.config.json` 里出现了 `keepAliveMinutes`（只可能是 5/10/20/40），
密码只在不输入密码重启后的凉启动里生效（下一次会话过期时 `[perf] relogin` 证明它从密钥库读到了密码）。

## 6. 判成功

八条全中才算真机通过：

1. 密码 + 验证码能进网格；
2. 顶部总数与 DSM Photos 网页版显示的一致；
3. 点开一张是大图，`←`/`→` 能切，Esc 能关；
4. 滚到底部会加载下一页（计数从 120 变 240）；
5. 第一个月份标题是库里最新的月份，向上一滚跨月时标题跟着变，屏幕上只有一条月份文本；
6. 把右侧时间轴拖到最老的年份松手，视口顶部落在那一年第一张（误差 ≤1 行），顶部月份也换成那个月；
7. 重启不问密码（第 4 步）；
8. `heartbeat.log` 里至少一条 `<ISO> ok`，终端里一条 `[perf] keepalive ok step=…`。

第 5、6 条的数据面已经用落盘会话直接发过请求验证（`Browse.Timeline get` 合计等于 count，四页
`Browse.Item list` 都严格倒序），还没在真机窗口里人工拖过。

## 7. 失败要记什么

只记这些，别贴地址/账号/sid/did：

- 停在哪一步（3.1 / 3.3 / 4 / 5）；
- 界面上的中文文案（例如「账号或密码不对」）；
- 终端里 `[perf]` 开头的行，和 `heartbeat.log` 的最后几行；
- NAS 的 DSM 版本号与是否开了两步验证。

拿到这些信息后，把 `docs/parity.md` 对应行的状态从「已做未验证」改成「已做并验证」，
并把第 5 步观察到的回收时间补到 `docs/perf.md`。
