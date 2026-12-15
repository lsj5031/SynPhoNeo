# 界面清单：每个屏幕 × 每个状态

范围：`client-nsh` 里窗口能到达的每个屏幕、面板、菜单、浮层与提示条，按产品演示顺序排列。
每一行是一个「屏幕 × 状态」格子；Normal 是窗口默认大小 1280×860 pt（2560×1720 px），
Narrow 是窗口最小大小 960×640 pt（1920×1280 px，工具栏自动切到紧凑布局）。

图例（每个格子一个核对框）：

- `- [x]` 已拍到，格子里的路径就是文件（相对 `docs/`）
- `- [ ] manual` 真实窗口里需要真人或特殊情况才到得了（系统对话框、真实账号的密码/
  两步验证、通行短语、断网、深色外观等），**不伪造截图**
- `- [ ]` 能到达但这一轮还没拍（下一轮补）

截图由 `client-nsh/scripts/visual.sh` 驱动真实窗口拍摄；清单与评审见 `docs/ui-review.md`，
图片说明见 `docs/screenshots/README.md`。当前库是真实 NAS 上的 993 张照片（相册 2 个，无标签、
无视频、无相机元数据），所以「标签面板」「筛选 0 结果」等状态在这份数据上到不了。

## 首次运行与启动（App）

| 屏幕 | 状态 | Normal 1280×860 | Narrow 960×640 |
| --- | --- | --- | --- |
| 启动 | 读取配置：骨架屏 + 「连接 NAS…」 | - [ ] manual | - [ ] manual |
| 启动 | 配置损坏：启动失败页（重试 / 改地址） | - [ ] manual | - [ ] manual |
| 首启表单 | 默认（空字段） | - [x] `screenshots/08-setup.png` | - [x] `screenshots/08-setup-narrow.png` |
| 首启表单 | 地址校验失败 | - [x] `screenshots/09-setup-error.png` | - [x] `screenshots/09-setup-error-narrow.png` |
| 首启表单 | 保存中（按钮禁用） | - [ ] manual | - [ ] manual |
| 首启表单 | 输入框聚焦 | - [ ] manual | - [ ] manual |

## 登录与账号

| 屏幕 | 状态 | Normal 1280×860 | Narrow 960×640 |
| --- | --- | --- | --- |
| 登录 | 检查已存会话「连接 NAS…」 | - [ ] manual | - [ ] manual |
| 登录 | 默认（https，空密码，刚聚焦） | - [x] `screenshots/10-login-default.png` | - [x] `screenshots/10-login-default-narrow.png` |
| 登录 | 首次运行、已填密码（无已存账号） | - [x] `screenshots/07-login.png` | - [x] `screenshots/07-login-narrow.png` |
| 登录 | http:// 明文确认警告 | - [x] `screenshots/12-login-plaintext.png` | - [x] `screenshots/12-login-plaintext-narrow.png` |
| 登录 | 地址不可达（错误写在地址下方） | - [x] `screenshots/11-login-error.png` | - [x] `screenshots/11-login-error-narrow.png` |
| 登录 | 密码错误 / IP 被封 | - [ ] manual | - [ ] manual |
| 登录 | 登录中（按钮忙碌禁用） | - [ ] manual | - [ ] manual |
| 登录 | 「记住这台 NAS 的密码」未勾选 | - [ ] manual | - [ ] manual |
| 登录 | 账号选择器（有已存账号） | - [ ] manual | - [ ] manual |
| 登录 | 两步验证码（OTP） | - [ ] manual | - [ ] manual |
| 登录 | 系统密钥库不可用提示 | - [ ] manual | - [ ] manual |
| 切换账号 | 默认（含退出提示条与撤销） | - [x] `screenshots/31-switch-account.png` | - [x] `screenshots/31-switch-account-narrow.png` |
| 切换账号 | http:// 明文确认警告 | - [ ] manual | - [ ] manual |
| 切换账号 | 地址或密码错误 | - [ ] manual | - [ ] manual |
| 重新登录 | 会话过期（重新登录页） | - [ ] manual | - [ ] manual |
| 账号 | 认证错误页 / 无权限 | - [ ] manual | - [ ] manual |

## 时间线（库）

| 屏幕 | 状态 | Normal 1280×860 | Narrow 960×640 |
| --- | --- | --- | --- |
| 时间线 | 首次载入（「载入中…」） | - [ ] manual | - [ ] manual |
| 时间线 | 默认：某个月的网格与底部 sticky 月头 | - [x] `screenshots/01-timeline.png` | - [x] `screenshots/01-timeline-narrow.png` |
| 时间线 | 按年筛选（路径带年份 ×） | - [x] `screenshots/13-year-range.png` | - [x] `screenshots/13-year-range-narrow.png` |
| 时间线 | 月份跳转：输入中与月份候选列表 | - [x] `screenshots/14-month-list.png` | - [x] `screenshots/14-month-list-narrow.png` |
| 时间线 | 月份跳转：错误写法提示 | - [ ] manual | - [ ] manual |
| 时间线 | 搜索：有结果与清空按钮 | - [x] `screenshots/16-search.png` | - [x] `screenshots/16-search-narrow.png` |
| 时间线 | 搜索：无结果空态 | - [x] `screenshots/17-search-empty.png` | - [x] `screenshots/17-search-empty-narrow.png` |
| 时间线 | 筛选后 0 结果空态 | - [ ] manual | - [ ] manual |
| 时间线 | 空库（一张照片也没有） | - [ ] manual | - [ ] manual |
| 时间线 | 离线提示条（离线原因 + 重连） | - [ ] manual | - [ ] manual |
| 地点列表 | 路径下拉：库 / 相册 / 文件夹 | - [x] `screenshots/15-places.png` | - [x] `screenshots/15-places-narrow.png` |
| 地点列表 | 条目多时的搜索框 | - [ ] manual | - [ ] manual |
| 筛选 | 筛选入口菜单（相机 / 镜头 / 类型） | - [x] `screenshots/18-filter-menu.png` | - [x] `screenshots/18-filter-menu-narrow.png` |
| 筛选 | 相机面板（无相机元数据时的空态） | - [x] `screenshots/19-filter-camera.png` | - [x] `screenshots/19-filter-camera-narrow.png` |
| 筛选 | 类型面板 | - [x] `screenshots/20-filter-type.png` | - [x] `screenshots/20-filter-type-narrow.png` |
| 筛选 | 标签面板（本库无标签） | - [ ] manual | - [ ] manual |
| 筛选 | 面板错误 / 载入中 / 更多（+N） | - [ ] manual | - [ ] manual |
| 筛选 | 已选筛选：chip + 清空 | - [x] `screenshots/21-filter-active.png` | - [x] `screenshots/21-filter-active-narrow.png` |
| 文件夹 | 文件夹树浮层 | - [x] `screenshots/23-folder-tree.png` | - [x] `screenshots/23-folder-tree-narrow.png` |
| 文件夹 | 树载入中 / 读不到 / 空文件夹选中 | - [ ] manual | - [ ] manual |
| 排序 | 排序菜单（当前项打勾） | - [x] `screenshots/24-sort-menu.png` | - [x] `screenshots/24-sort-menu-narrow.png` |
| 工具栏 | 「⋯」更多菜单 | - [x] `screenshots/25-more-menu.png` | - [x] `screenshots/25-more-menu-narrow.png` |
| 工具栏 | 缩略图密度 小 / 中 / 大 | - [ ] | - [ ] |
| 工具栏 | 悬浮提示（Tooltip） | - [ ] manual | - [ ] manual |
| 工具栏 | 键盘焦点环 | - [ ] manual | - [ ] manual |
| 工具栏 | 紧凑 / 紧窄布局（宽度 < 1200 / < 1040） | - [x] 见所有 `-narrow.png` | - [x] 见所有 `-narrow.png` |

## 相册

| 屏幕 | 状态 | Normal 1280×860 | Narrow 960×640 |
| --- | --- | --- | --- |
| 相册列表 | 默认（封面 + 名称 + 张数） | - [x] `screenshots/02-albums.png` | - [x] `screenshots/02-albums-narrow.png` |
| 相册列表 | 载入中 / 空 / 读取失败 | - [ ] manual | - [ ] manual |
| 相册详情 | 默认（按月分组） | - [x] `screenshots/03-album-months.png` | - [x] `screenshots/03-album-months-narrow.png` |
| 相册详情 | 月份跳转落点（段头压在 sticky 下） | - [x] `screenshots/04-month-jump.png` | - [x] `screenshots/04-month-jump-narrow.png` |
| 相册详情 | 载入中 | - [ ] manual | - [ ] manual |
| 相册详情 | 空相册 | - [ ] manual | - [ ] manual |
| 相册详情 | 读取失败 | - [ ] manual | - [ ] manual |
| 相册详情 | 输入通行短语 / 密码不对 | - [ ] manual | - [ ] manual |
| 相册详情 | 排序菜单 | - [ ] manual | - [ ] manual |

## 灯箱（大图）

| 屏幕 | 状态 | Normal 1280×860 | Narrow 960×640 |
| --- | --- | --- | --- |
| 灯箱 | 照片已载入（默认控件） | - [x] `screenshots/05-lightbox.png` | - [x] `screenshots/05-lightbox-narrow.png` |
| 灯箱 | 信息行展开（拍摄信息） | - [x] `screenshots/06-details.png` | - [x] `screenshots/06-details-narrow.png` |
| 灯箱 | 大图载入中 | - [ ] manual | - [ ] manual |
| 灯箱 | 大图失败（错误 + 打开原图） | - [ ] manual | - [ ] manual |
| 灯箱 | 放大后（缩放读数） | - [ ] manual | - [ ] manual |
| 灯箱 | 视频播放控件 | - [ ] manual | - [ ] manual |
| 灯箱 | 视频无法解码（系统播放器打开） | - [ ] manual | - [ ] manual |
| 灯箱 | 打开原图失败 | - [ ] manual | - [ ] manual |

## 命令面板、帮助、设置与提示

| 屏幕 | 状态 | Normal 1280×860 | Narrow 960×640 |
| --- | --- | --- | --- |
| 命令面板 | 打开（命令列表 + 月份命令） | - [x] `screenshots/26-command-palette.png` | - [x] `screenshots/26-command-palette-narrow.png` |
| 命令面板 | 无匹配命令 | - [x] `screenshots/27-command-empty.png` | - [x] `screenshots/27-command-empty-narrow.png` |
| 快捷键 | 帮助面板（全部快捷键） | - [x] `screenshots/28-help.png` | - [x] `screenshots/28-help-narrow.png` |
| 设置 | 设置面板（缓存 / 每页 / 路径 / 账号） | - [x] `screenshots/29-settings.png` | - [x] `screenshots/29-settings-narrow.png` |
| 提示条 | 清空筛选后可撤销 | - [x] `screenshots/30-toast-undo.png` | - [x] `screenshots/30-toast-undo-narrow.png` |
| 提示条 | 清缓存后（不可撤销，带「再取一次」） | - [ ] manual | - [ ] manual |

## 外观

| 屏幕 | 状态 | Normal 1280×860 | Narrow 960×640 |
| --- | --- | --- | --- |
| 全部屏幕 | 深色主题（跟随系统外观） | - [ ] manual | - [ ] manual |
| 全部屏幕 | 浅色主题 | - [x] 见以上所有图 | - [x] 见以上所有图 |
