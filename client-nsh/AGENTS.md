# client-nsh 的工作规矩

这是 NSH 原生客户端的目录。下面几条是会改变做法硬规矩，动手前先看一遍。

1. **先复用，再参考，最后才自己写。** 写任何 DSM 接口之前，先读 `docs/references.md`；
   项目里 `gateway/src/dsm/*`、`gateway/src/sessions.ts`、`gateway/src/errors.ts` 已经打通了
   登录、OTP、did、会话和错误码，能直接搬就直接搬，不要重写一遍再去对齐。
2. **接口知识查清单，不凭记忆。** 需要新的 `SYNO.*` 端点或参数时，按 `docs/references.md`
   第二节去查（项目内 `gateway/` → 官方文档 → 社区名录），不要凭印象拼参数名。
3. **按许可决定能借到什么程度。** 只有 MIT/Apache-2.0 这类许可的代码可以复制；GPL/AGPL
   只读不抄，读懂后按自己的写法重写（只借接口事实）；没有许可证的项目只黑盒观察。
   任何借鉴都在文件顶部注释里注明来源仓库与文件路径。
4. **官方优先。** Synology 官方文档与社区说法冲突时以官方为准；`session_timeout` 和
   `remember` 不是官方 `SYNO.API.Auth` 参数，别再试。会话时长只能靠 DSM 的 Logout timer。
5. **记住已经踩过的错误码。** 400 密码错、401 账号停用、402 无 Photos 权限、
   403 需要验证码、404 验证码不对、406 文案即「请填验证码」、119 会话失效且**不静默重登**。

完整的参考实现清单、许可核实结果和待核实项见 [`docs/references.md`](docs/references.md)。
