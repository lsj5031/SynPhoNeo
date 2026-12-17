# 界面清单：每个屏幕 × 每个状态

范围：`client-nsh` 里窗口能到达的每个屏幕、面板、菜单、浮层与提示条，按产品演示顺序排列。
每一行是一个「屏幕 × 状态」格子；Normal 是窗口默认大小 1280×860 pt（2560×1720 px），
Narrow 是窗口最小大小 960×640 pt（1920×1280 px，工具栏自动切到紧凑布局）。

图例（每个格子一个核对框）：

- `- [x]` 已拍到，格子里的路径就是文件（相对 `docs/`）
- `- [ ] manual（原因）` 真实窗口里需要真人、操作系统状态或系统媒体环境才到得了，**不伪造截图**；
  每一格都写了原因，末尾也汇总了一遍

截图由 `client-nsh/scripts/visual.sh` 驱动真实窗口拍摄；清单与评审见 `docs/ui-review.md`，
图片说明见 `docs/screenshots/README.md`。

数据来源：真实 NAS 的库有 993 张照片、2 个相册，没有标签、视频或相机元数据。真实库拍不到的
状态（空库、筛选 0 结果、标签面板、相机/镜头元数据、共享相册口令、各类读盘失败与忙碌/载入中）
由脚本启动的本地 fixture NAS（`client-nsh/test/.visual/mock_dsm.py`）驱动**同一个真实应用窗口**拍摄：
只有网络一端是 fixture，界面与流程都是真的，种子数据来自测试用的 fixture。真实库负责其余状态。

## 首次运行与启动（App）

| 屏幕 | 状态 | Normal 1280×860 | Narrow 960×640 |
| --- | --- | --- | --- |
| 启动 | 读取配置：骨架屏 + 「连接 NAS…」 | - [ ] manual（启动瞬间，窗口接上前已过去） | - [ ] manual（启动瞬间，窗口接上前已过去） |
| 启动 | 配置损坏：启动失败页（填写地址） | - [x] `screenshots/46-startup-error.png` | - [x] `screenshots/46-startup-error-narrow.png` |
| 首启表单 | 默认（空字段） | - [x] `screenshots/08-setup.png` | - [x] `screenshots/08-setup-narrow.png` |
| 首启表单 | 地址校验失败 | - [x] `screenshots/09-setup-error.png` | - [x] `screenshots/09-setup-error-narrow.png` |
| 首启表单 | 保存中（按钮禁用） | - [ ] manual（本地保存 <100 ms，拍不到稳定帧） | - [ ] manual（本地保存 <100 ms，拍不到稳定帧） |
| 首启表单 | 输入框聚焦 | - [x] `screenshots/43-setup-focus.png` | - [x] `screenshots/43-setup-focus-narrow.png` |

## 登录与账号

| 屏幕 | 状态 | Normal 1280×860 | Narrow 960×640 |
| --- | --- | --- | --- |
| 登录 | 检查已存会话「连接 NAS…」 | - [ ] manual（要系统密钥库里的真密码，脚本不写系统密钥库） | - [ ] manual（要系统密钥库里的真密码，脚本不写系统密钥库） |
| 登录 | 默认（https，空密码，刚聚焦） | - [x] `screenshots/10-login-default.png` | - [x] `screenshots/10-login-default-narrow.png` |
| 登录 | 首次运行、已填密码（无已存账号） | - [x] `screenshots/07-login.png` | - [x] `screenshots/07-login-narrow.png` |
| 登录 | http:// 明文确认警告 | - [x] `screenshots/12-login-plaintext.png` | - [x] `screenshots/12-login-plaintext-narrow.png` |
| 登录 | 地址不可达（错误写在地址下方） | - [x] `screenshots/11-login-error.png` | - [x] `screenshots/11-login-error-narrow.png` |
| 登录 | 密码错误 / IP 被封 | - [x] `screenshots/48-login-bad-password.png`<br>`screenshots/49-login-ip-blocked.png` | - [x] `screenshots/48-login-bad-password-narrow.png`<br>`screenshots/49-login-ip-blocked-narrow.png` |
| 登录 | 登录中（按钮忙碌禁用） | - [x] `screenshots/47-login-busy.png` | - [x] `screenshots/47-login-busy-narrow.png` |
| 登录 | 「记住这台 NAS 的密码」未勾选 | - [x] `screenshots/44-login-remember-off.png` | - [x] `screenshots/44-login-remember-off-narrow.png` |
| 登录 | 账号选择器（有已存账号） | - [x] `screenshots/45-login-picker.png` | - [x] `screenshots/45-login-picker-narrow.png` |
| 登录 | 两步验证码（OTP） | - [x] `screenshots/50-login-otp.png` | - [x] `screenshots/50-login-otp-narrow.png` |
| 登录 | 系统密钥库不可用提示 | - [ ] manual（取决于系统密钥库是否可用） | - [ ] manual（取决于系统密钥库是否可用） |
| 切换账号 | 默认（含退出提示条与撤销） | - [x] `screenshots/31-switch-account.png` | - [x] `screenshots/31-switch-account-narrow.png` |
| 切换账号 | http:// 明文确认警告 | - [x] `screenshots/41-switch-plaintext.png` | - [x] `screenshots/41-switch-plaintext-narrow.png` |
| 切换账号 | 地址错误（密码错误见登录页） | - [x] `screenshots/42-switch-error.png` | - [x] `screenshots/42-switch-error-narrow.png` |
| 重新登录 | 会话过期（库内提示条 / 重新登录页） | - [x] `screenshots/53-relogin-banner.png`<br>`screenshots/54-relogin-form.png` | - [x] `screenshots/53-relogin-banner-narrow.png`<br>`screenshots/54-relogin-form-narrow.png` |
| 账号 | 被停用 / 无 Photos 权限 | - [x] `screenshots/51-auth-disabled.png`<br>`screenshots/52-auth-no-photos.png` | - [x] `screenshots/51-auth-disabled-narrow.png`<br>`screenshots/52-auth-no-photos-narrow.png` |

## 时间线（库）

| 屏幕 | 状态 | Normal 1280×860 | Narrow 960×640 |
| --- | --- | --- | --- |
| 时间线 | 首次载入（「载入中…」） | - [x] `screenshots/56-timeline-loading.png` | - [x] `screenshots/56-timeline-loading-narrow.png` |
| 时间线 | 默认：某个月的网格与底部 sticky 月头 | - [x] `screenshots/01-timeline.png` | - [x] `screenshots/01-timeline-narrow.png` |
| 时间线 | 按年筛选（路径带年份 ×） | - [x] `screenshots/13-year-range.png` | - [x] `screenshots/13-year-range-narrow.png` |
| 时间线 | 月份跳转：输入中与月份候选列表 | - [x] `screenshots/14-month-list.png` | - [x] `screenshots/14-month-list-narrow.png` |
| 时间线 | 月份跳转：错误写法提示 | - [x] `screenshots/35-month-error.png` | - [x] `screenshots/35-month-error-narrow.png` |
| 时间线 | 搜索：有结果与清空按钮 | - [x] `screenshots/16-search.png` | - [x] `screenshots/16-search-narrow.png` |
| 时间线 | 搜索：无结果空态 | - [x] `screenshots/17-search-empty.png` | - [x] `screenshots/17-search-empty-narrow.png` |
| 时间线 | 筛选后 0 结果空态 | - [x] `screenshots/57-filter-zero.png` | - [x] `screenshots/57-filter-zero-narrow.png` |
| 时间线 | 空库（一张照片也没有） | - [x] `screenshots/55-library-empty.png` | - [x] `screenshots/55-library-empty-narrow.png` |
| 时间线 | 离线提示条（离线原因 + 重连） | - [x] `screenshots/58-offline-banner.png` | - [x] `screenshots/58-offline-banner-narrow.png` |
| 时间线 | 冷启动离线：缓存网格 / 月条 / 标「缓存」的计数 / 重连与切换账号 | - [x] `screenshots/76-offline-start.png` | - [x] `screenshots/76-offline-start-narrow.png` |
| 时间线 | 筛选失败：保留原网格与原筛选 / 离线条带「重试」 | - [x] `screenshots/77-filter-fail.png` | - [x] `screenshots/77-filter-fail-narrow.png` |
| 地点列表 | 路径下拉：库 / 相册 / 文件夹 | - [x] `screenshots/15-places.png` | - [x] `screenshots/15-places-narrow.png` |
| 地点列表 | 条目多时的搜索框 | - [x] `screenshots/37-path-search.png` | - [x] `screenshots/37-path-search-narrow.png` |
| 筛选 | 筛选入口菜单（相机 / 镜头 / 类型） | - [x] `screenshots/18-filter-menu.png` | - [x] `screenshots/18-filter-menu-narrow.png` |
| 筛选 | 相机面板（无相机元数据时的空态） | - [x] `screenshots/19-filter-camera.png` | - [x] `screenshots/19-filter-camera-narrow.png` |
| 筛选 | 类型面板 | - [x] `screenshots/20-filter-type.png` | - [x] `screenshots/20-filter-type-narrow.png` |
| 筛选 | 标签面板（fixture NAS 有标签） | - [x] `screenshots/22-filter-tags.png` | - [x] `screenshots/22-filter-tags-narrow.png` |
| 筛选 | 面板错误 / 更多（+N） | - [x] `screenshots/68-facets-error.png`<br>`screenshots/69-facets-more.png` | - [x] `screenshots/68-facets-error-narrow.png`<br>`screenshots/69-facets-more-narrow.png` |
| 筛选 | 已选筛选：chip + 清空 | - [x] `screenshots/21-filter-active.png` | - [x] `screenshots/21-filter-active-narrow.png` |
| 文件夹 | 文件夹树浮层 | - [x] `screenshots/23-folder-tree.png` | - [x] `screenshots/23-folder-tree-narrow.png` |
| 文件夹 | 树载入中 / 读不到 / 空文件夹选中 | - [x] `screenshots/61-folder-loading.png`<br>`screenshots/59-folder-error.png`<br>`screenshots/60-folder-empty.png` | - [x] `screenshots/61-folder-loading-narrow.png`<br>`screenshots/59-folder-error-narrow.png`<br>`screenshots/60-folder-empty-narrow.png` |
| 排序 | 排序菜单（当前项打勾） | - [x] `screenshots/24-sort-menu.png` | - [x] `screenshots/24-sort-menu-narrow.png` |
| 工具栏 | 「⋯」更多菜单 | - [x] `screenshots/25-more-menu.png` | - [x] `screenshots/25-more-menu-narrow.png` |
| 工具栏 | 缩略图密度 小 / 中 / 大 | - [x] `screenshots/32-density-small.png`<br>`screenshots/33-density-medium.png`<br>`screenshots/34-density-large.png` | - [x] `screenshots/32-density-small-narrow.png`<br>`screenshots/33-density-medium-narrow.png`<br>`screenshots/34-density-large-narrow.png` |
| 工具栏 | 悬浮提示（Tooltip） | - [ ] manual（悬停由系统鼠标触发，测试驱动没有悬停） | - [ ] manual（悬停由系统鼠标触发，测试驱动没有悬停） |
| 工具栏 | 键盘焦点环 | - [x] `screenshots/36-toolbar-focus.png` | - [x] `screenshots/36-toolbar-focus-narrow.png` |
| 工具栏 | 紧凑 / 紧窄布局（宽度 < 1200 / < 1040） | - [x] 见所有 `-narrow.png` | - [x] 见所有 `-narrow.png` |

## 相册

| 屏幕 | 状态 | Normal 1280×860 | Narrow 960×640 |
| --- | --- | --- | --- |
| 相册列表 | 默认（封面 + 名称 + 张数） | - [x] `screenshots/02-albums.png` | - [x] `screenshots/02-albums-narrow.png` |
| 相册列表 | 载入中 / 空 / 读取失败 | - [x] `screenshots/70-albums-loading.png`<br>`screenshots/62-albums-empty.png`<br>`screenshots/63-albums-error.png` | - [x] `screenshots/70-albums-loading-narrow.png`<br>`screenshots/62-albums-empty-narrow.png`<br>`screenshots/63-albums-error-narrow.png` |
| 相册详情 | 默认（按月分组） | - [x] `screenshots/03-album-months.png` | - [x] `screenshots/03-album-months-narrow.png` |
| 相册详情 | 月份跳转落点（段头压在 sticky 下） | - [x] `screenshots/04-month-jump.png` | - [x] `screenshots/04-month-jump-narrow.png` |
| 相册详情 | 载入中（相册卡片显示「正在读…」） | - [x] `screenshots/71-album-loading.png` | - [x] `screenshots/71-album-loading-narrow.png` |
| 相册详情 | 空相册 | - [x] `screenshots/64-album-empty.png` | - [x] `screenshots/64-album-empty-narrow.png` |
| 相册详情 | 读取失败 | - [x] `screenshots/65-album-error.png` | - [x] `screenshots/65-album-error-narrow.png` |
| 相册详情 | 输入通行短语 / 口令不对 | - [x] `screenshots/66-album-passphrase.png`<br>`screenshots/67-album-passphrase-wrong.png` | - [x] `screenshots/66-album-passphrase-narrow.png`<br>`screenshots/67-album-passphrase-wrong-narrow.png` |
| 相册详情 | 排序菜单 | - [x] `screenshots/38-album-sort-menu.png` | - [x] `screenshots/38-album-sort-menu-narrow.png` |

## 灯箱（大图）

| 屏幕 | 状态 | Normal 1280×860 | Narrow 960×640 |
| --- | --- | --- | --- |
| 灯箱 | 照片已载入（默认控件） | - [x] `screenshots/05-lightbox.png` | - [x] `screenshots/05-lightbox-narrow.png` |
| 灯箱 | 信息行展开（拍摄信息） | - [x] `screenshots/06-details.png` | - [x] `screenshots/06-details-narrow.png` |
| 灯箱 | 大图载入中（先显示快速图，角标「大图载入中…」） | - [x] `screenshots/72-lightbox-loading.png` | - [x] `screenshots/72-lightbox-loading-narrow.png` |
| 灯箱 | 大图失败（错误 + 打开原图） | - [x] `screenshots/73-lightbox-error.png` | - [x] `screenshots/73-lightbox-error-narrow.png` |
| 灯箱 | 放大后（缩放读数） | - [x] `screenshots/39-lightbox-zoom.png` | - [x] `screenshots/39-lightbox-zoom-narrow.png` |
| 灯箱 | 视频播放控件 | - [ ] manual（需要真实视频文件与系统媒体播放） | - [ ] manual（需要真实视频文件与系统媒体播放） |
| 灯箱 | 视频无法解码（系统播放器打开） | - [ ] manual（需要真实视频文件与系统解码器） | - [ ] manual（需要真实视频文件与系统解码器） |
| 灯箱 | 打开原图失败 | - [ ] manual（交给系统默认应用，失败取决于系统环境；测试驱动不启动外部程序） | - [ ] manual（交给系统默认应用，失败取决于系统环境；测试驱动不启动外部程序） |

## 命令面板、帮助、设置与提示

| 屏幕 | 状态 | Normal 1280×860 | Narrow 960×640 |
| --- | --- | --- | --- |
| 命令面板 | 打开（命令列表 + 月份命令） | - [x] `screenshots/26-command-palette.png` | - [x] `screenshots/26-command-palette-narrow.png` |
| 命令面板 | 无匹配命令 | - [x] `screenshots/27-command-empty.png` | - [x] `screenshots/27-command-empty-narrow.png` |
| 快捷键 | 帮助面板（全部快捷键） | - [x] `screenshots/28-help.png` | - [x] `screenshots/28-help-narrow.png` |
| 设置 | 设置面板（缓存 / 账号） | - [x] `screenshots/29-settings.png` | - [x] `screenshots/29-settings-narrow.png` |
| 提示条 | 清空筛选后可撤销 | - [x] `screenshots/30-toast-undo.png` | - [x] `screenshots/30-toast-undo-narrow.png` |
| 提示条 | 清空缓存后（可撤销） | - [x] `screenshots/75-toast-cache.png` | - [x] `screenshots/75-toast-cache-narrow.png` |

## 外观

| 屏幕 | 状态 | Normal 1280×860 | Narrow 960×640 |
| --- | --- | --- | --- |
| 全部屏幕 | 深色主题（跟随系统外观） | - [ ] manual（跟随系统外观，应用内没有切换） | - [ ] manual（跟随系统外观，应用内没有切换） |
| 全部屏幕 | 浅色主题 | - [x] 见以上所有图 | - [x] 见以上所有图 |

## 仍为 manual 的格子与原因

本轮只留下 9 个状态（18 个大小格）没有截图，原因分四类：

- **启动与保存的瞬时状态**（启动「连接 NAS…」、首启表单保存中、登录检查已存会话）：都在
  一个本地动作的不到 1 秒里；窗口接上测试驱动时已经过去，另一个还依赖系统密钥库里的真密码
  （脚本不写系统密钥库），截图会不稳定或必须造假状态。
- **操作系统状态**（系统密钥库不可用提示、深色主题、悬浮 Tooltip）：取决于这台机器的密钥库/
  外观设置或系统鼠标悬停；应用内没有对应开关，测试驱动也没有悬停动作。
- **视频的系统媒体环境**（灯箱视频播放控件、视频无法解码）：需要真实视频文件与系统解码器；
  fixture NAS 不提供视频样本，也不伪造系统播放器画面。
- **系统外部程序**（灯箱打开原图失败）：打开原图交给系统默认应用，失败与否取决于系统有没有
  能打开该 URL 的应用及系统调用结果；测试驱动不启动外部程序，故保留 manual。

系统文件对话框（打开原图后的系统「打开方式」）不属于应用内界面，不在此清单。
