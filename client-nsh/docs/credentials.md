# 凭据：DSM 密码在系统密钥库（2026-12-08）

「登录一次之后不用再管」靠两件事：密码存进操作系统的密钥库，会话被 DSM 回收时用这份密码静默重登。
保活节奏本身见 `docs/perf.md` 第十二节；这里只讲密码放在哪、什么时候写、什么时候删、真机上验证到了什么。

## 存什么、存在哪

用 `nsh-secure-storage` 0.1.0（nsh.dev 生态里的 nshm，仿 `flutter_secure_storage`，一个 API 覆盖
macOS Keychain / Windows Credential Manager / Linux Secret Service / Android Keystore）。
`nsh add nsh-secure-storage` 写进 `nsh.json` 的 `dependencies`，TSX 侧从 `nsh-secure-storage` 与
`nsh-secure-storage/rust` 导入；应用没有一行平台分支代码。

| 项 | 值 |
| --- | --- |
| 存的东西 | **只有 DSM 密码**（一个条目一台 NAS 一个账号） |
| 条目的 key | `dsm-password:` + `sha256(地址 + "\n" + 账号)` 的十六进制，与 `months.json` 的 `identity` 同一个哈希（`src/months.ts` 的 `identityOf`） |
| 不存的东西 | sid、did、地址、账号明文；sid/did 仍在 `session` 文件里（AES-GCM，密钥在 `session.key`） |
| 不写的地方 | `nas.config.json`、`months.json`、`view.json`、`heartbeat.log`、`[perf]` 日志行、错误信息、截图 |
| 写入时机 | 密码登录成功之后（`AuthGate.signIn` → `rememberPassword()`） |
| 删除时机 | 切换账号表单里的「忘记密码」按两次（就地确认，`vault.forget(identity)`）；或那里勾选「不记住这台 NAS 的密码」并提交；或条目被系统判定损坏后下次登录重写 |
| 读的时机 | 应用启动时（会话不在或过期，`resume` → `reloginSilently`）；会话过期（119/401）时的静默重登 |
| 保留时机 | 退出登录本身**不删**密码：删除是「忘记密码」这另一个动作（`test/logout-forget.test.tsx`） |

Windows 上 `nsh-secure-storage` 只把 **AES-256 密钥**放进 Credential Manager，值用 AES-GCM 加密后
写在 `%LOCALAPPDATA%\nsh-secure-storage\<sha256(app id)>\<sha256(account)>.values`。

条目按应用 id 分开：id 变了之后，旧 id 下的密码不再被读到（升级后第一次启动可能要再输一次密码，
旧条目留着不删，见 `docs/install.md` 第 4.1 节）。数据目录的迁移不碰密钥库。

## 密钥库不可用时

`LOCKED` / `NOT_AVAILABLE` / `CORRUPT` / `AUTH_*` / `MISSING_ENTITLEMENT` 等任何拒绝都不会让应用崩：
`SystemVault` 把状态置为 `unavailable`，`save` 返回 false、`load` 返回 null，表单下面多一行小字说明原因
（例如「这台机器没有可用的系统密钥库（ERR_SECURE_STORAGE_NOT_AVAILABLE）：这次不保存密码，下次启动要重新输入」）。
本次会话的密码仍在内存里，所以这次运行期间会话过期还能静默重登；重启之后就得重新输入。
Linux 没有 keyring、或者密钥环锁着，走的就是这条路。降级路径有测试：`test/credentials.test.tsx` 第三条。

## 真机验证：Windows Credential Manager（mercury，2026-12-08）

用一个临时探针应用（`nsh run`，真 Win32 宿主，走真实后端，不是 mock）写一条 `probe-secret-<时间戳>`、
读回、再删除。探针用完即删，不在仓库里。

### 证据 1：`cmdkey /list` 能看到条目

写入之后：

```
Target: LegacyGeneric:target=nsh-secure-storage/bnNoX3NlY3VyZV9zdG9yYWdl/Y29tLmV4YW1wbGUuc3lucGhvbmVv
Type: Generic
User: bnNoX3NlY3VyZV9zdG9yYWdl
Local machine persistence
```

`bnNoX3NlY3VyZV9zdG9yYWdl` 是 `nsh_secure_storage` 的 base64url，`Y29tLmV4YW1wbGUuc3lucGhvbmVv`
是探针当时那个占位应用 id `com.example.synphoneo`（现在的 id 是 `io.github.lsj5031.synphoneo`，
base64url 与下面的哈希都跟着变）。加密值文件：

```
%LOCALAPPDATA%\nsh-secure-storage\d5555c6a…4773\ab7c59e2…dc99.values
```

### 证据 2：读回的值与输入一致

探针日志（`[probe]`，值本身不打印）：

```
[probe] password-len=26
[probe] wrote=true state=ready
[probe] read=match state=ready
```

`read=match` 是内存里逐字符比较的结果：从 Credential Manager 取 AES key、从 `.values` 解出记录、
与写入的字符串相等。

### 证据 3：删除之后记录消失

```
[probe] deleted=true after=null state=ready
```

删除后 `.values` 变成 `{"version":1,"records":{}}`（26 B），再读返回 null。

**`cmdkey /list` 里那个 target 仍在**，这是 crate 的设计而不是残留密码：Credential Manager 里只放
AES 密钥，值在文件里；删掉最后一个记录时密钥保留，下一次写入复用（`src/windows/mod.rs` 的
`delete` 只改文件，`delete_all` 只删文件）。target 里没有一个字节的密码，扫描见下一条。

### 证据 4：明文密码一次都没出现

写入之后立刻扫描两个目录（应用数据目录与密钥库落盘目录）：

```
grep -rl "probe-secret-" "$LOCALAPPDATA/nsh-secure-storage" "$APPDATA/com.example.synphoneo"
matches: 0
```

`%APPDATA%\com.example.synphoneo\` 里的 `session`、`months.json`、`view.json`、`logs\app.log` 都不含明文；
测试里也有同样的检查（`test/credentials.test.tsx` 的 `leak:no` 与 `logs:clean` 读数：会话文件、月份文件、
视图文件、每一行 console 输出都不含密码）。

### 平台状态

| 平台 | 状态 |
| --- | --- |
| Windows（本机） | **已用真实 Credential Manager 验证**：写入、读回、删除、明文扫描四条如上 |
| macOS Keychain | 未在真机验证（本机是 Windows；crate 自测通过，TSX 侧未跑） |
| Linux Secret Service | 未在真机验证（crate 在 CI 里对 gnome-keyring 测过；本机没有） |
| Android Keystore / iOS Keychain | 未在真机验证（本机没有设备） |

密钥库不可用的降级路径在无头测试里覆盖（`test/credentials.test.tsx`），不依赖任何平台 API；
应用代码里也没有 `cfg(windows)` 之类的分支。
