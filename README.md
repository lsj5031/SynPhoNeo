# SynPhoNeo

[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

A fast desktop app for the photos on your Synology NAS, built because the official Synology Photos web page feels slow to use.

![A 19-second tour: a scroll, the year rail, a month jump, the lightbox, a folder
search](docs/demo/synphoneo-demo.webp)

**A 19-second tour, 24 fps** — a scroll through a year with the year rail opening over
the moving grid, a typed month jump, the lightbox with two page turns, and a folder
search that narrows the grid. The [MP4](docs/demo/synphoneo-demo.mp4) is the same tour
at the window's own size, 2560 × 1520.

![A short album: the covers, one album's grid, a photo, two page turns](docs/demo/synphoneo-album.webp)

**One album in ten seconds** — the covers, an album's own grid, one photo and two page
turns. The [MP4](docs/demo/synphoneo-album.mp4) is 2560 × 1520.

---

## Why use it instead of the DSM web page

SynPhoNeo was built for one reason: the official Synology Photos web page feels slow in
everyday use. It runs in a browser tab made for every device, so it asks the NAS for
things a desktop window does not need, and it keeps only a little of what it gets.

SynPhoNeo is a native desktop window that reads the same library:

- **The whole library scrolls.** Only the rows near the screen are built, so a library of
  tens of thousands of photos does not stall the window.
- **Thumbnails stay on your PC.** The first pass asks the NAS; after that, scrolling
  back through the same photos is instant, even with no NAS traffic at all.
- **It opens where you left off.** Your place, your filters, your thumbnail size and
  the sort order come back on the next start.
- **It signs in without the password.** The password is kept by Windows (Credential
  Manager) and the NAS session is kept encrypted on disk, so a restart goes straight to
  your photos. You type the password again only when the NAS drops the session.
- **The keyboard works like a photo app.** Arrow keys, Home/End, PageUp/PageDown,
  `/` for search, `M` for a month, `?` for the shortcut list.
- **Read-only, for real.** Nothing in the library is ever renamed, moved or deleted.

Your photos never leave your own network. The app talks to your NAS and to nothing else.

## Speed you can feel

SynPhoNeo exists because the official Synology Photos web page feels slow in a browser.
It is a desktop window, not a browser tab, so it draws the grid itself and does only the
work the screen needs.

- **The library opens before the count finishes.** The first 120 photos are drawn as soon
  as they arrive. On a later start, the month list comes from a small cache on disk
  (about 12 KB for 20,067 photos) while the app checks the NAS for new photos in the
  background.
- **A big timeline scrolls like a small one.** The app builds only the rows near the
  screen: the visible rows plus three above and below. Fast scrolling drops requests for
  photos that have left the screen.
- **Thumbnails come back from your PC.** The app keeps them on disk (2 GB by default,
  adjustable in `nas.config.json`). A second start sends no thumbnail requests at all.
- **A photo opens without a black frame.** The lightbox shows the grid thumbnail at once
  and swaps in the large image when it arrives. The next and previous photos are fetched
  ahead of time, and a photo you already viewed opens from the cache.
- **A jump does not read the pages before it.** Type a month with `M`; the app requests
  that page while you type. A jump two years back costs about the same as a nearby
  month.
- **The mouse wheel moves a visible amount.** One notch moves a third of the window, or
  one full row, at any display scaling.

### Real measurements

These numbers were recorded on the test PC (Windows, same LAN as the NAS, December
2026). They are single recordings, not a stress test. A busy NAS or a cold disk is
slower.

| What | Result | Conditions |
|---|---|---|
| First screen of 120 photos | **0.7 s** | 20,067 photos, thumbnail cache empty, NAS metadata warm |
| Month list ready after start | **0.22 s** | 20,067 photos, month cache on disk, measured from app start |
| First start with no month cache | 1.5–4.7 s | 20,067 photos; the NAS count and month list are the wait |
| Second start thumbnails | **0 requests** | first start: 42 requests, 2.0 MB |
| Jump to a month two years back | **0.6 s** | 87,733 photos, packaged app; a nearby month took 0.8 s |
| Large photo in the lightbox | 82–181 ms, 0.1–0.6 MB | 20,067 photos, 1080–3840 px sources; cached photos open at once |
| Scrolling a 20,067-photo timeline | 1.5 ms median, 7.6 ms worst | time to draw a new screen, 120 samples, test library on the same PC with no network delay; none over 16 ms (one frame at 60 fps) |

Two limits to know. When the NAS itself has not been asked for a while, its first count
can take several seconds: in one recording, the first photo took 3.8 s. The 0.22 s
start figure is measured from app start (about 0.2 s of it restores the session), not
from double-click. And the official Synology Photos web page was **not** timed under
the same conditions, so no side-by-side speed number is claimed here. Detailed
logs are in [`client-nsh/docs/perf.md`](client-nsh/docs/perf.md).

## What you need

- A **Synology NAS** with the **Synology Photos** package installed and your photos
  added to it.
- A DSM account that can open Synology Photos. Read access is enough.
- The PC and the NAS on the same network (a home LAN is the normal case).

| System | Download | Build from source |
|---|---|---|
| **Windows 10 or 11, 64-bit** | `SynPhoNeo-windows.zip` from [Releases](../../releases): unzip it, double-click `SynPhoNeo.exe`. | `bash client-nsh/scripts/package.sh` on Windows writes `client-nsh/dist/SynPhoNeo.zip`. |
| **macOS 14 or later, Apple silicon** | `Synphoneo-macos-arm64.zip` from [Releases](../../releases): unzip it, open `SynPhoNeo.app` (first launch: right-click → Open). | The same command on a Mac writes `client-nsh/dist/SynPhoNeo.zip`. |
| **Linux, 64-bit** | `SynPhoNeo-linux-x64.zip` from [Releases](../../releases): unzip it, run `SynPhoNeo/SynPhoNeo`. Needs GTK 4.14 or later, Pango and WebKitGTK 6.0. | The same command on Linux (same libraries) writes `client-nsh/dist/SynPhoNeo.zip`. |

You do not need Node, .NET, a browser, or Administrator rights.

## Get the app

Every system gets one zip and no installer. Unzip it anywhere — the Desktop, a folder on
a USB stick — and start the app the way the table says. The whole app is inside that
folder: to remove it, delete the folder; to move it to another computer, copy the folder.

Windows may ask whether you trust an app from an unknown publisher, and macOS asks the
same on the first launch. That is normal for an app that is not signed with a paid
certificate. On macOS, right-click the app and choose **Open**.

## The first run

1. **NAS address.** Type the address of your NAS, for example
   `https://192.168.1.10:5001`. If you leave out `https://` the app adds it and uses
   port `5001`. You can find the port in DSM under **Control Panel → Login Portal**.
2. **Account.** Your DSM user name, in **登录账号** (login account). On a first run a
   short form asks for the address and the account only: press **「保存并连接」** (save
   and connect), and the login form opens with both filled in. **选择账号** (choose an
   account) opens the accounts this computer has used; picking one fills both fields.
3. **Password.** Type it in **DSM 密码** (DSM password), on the same form as the address
   and the account. One press of **「登录」** (log in) sends all three to the NAS. No
   later screen asks for the password again.
4. **「记住这台 NAS 的密码」** (remember this NAS's password) is the box under the button,
   and it is ticked already. It decides one thing only, the password: ticked, the app
   keeps it in your system's key store and the next start opens without asking; not
   ticked, the app deletes the copy it saved and the next start asks again.
5. **Two-factor code, if the account uses one.** When the NAS asks, the form swaps the
   password field for **「输入认证器里的 6 位验证码」** (the 6-digit code from your
   authenticator app). Type the code and press **「验证」** (verify). The app sends its
   saved device token with each login, so the NAS usually skips the code, and the app
   stops using that token after 30 days.

Then the timeline opens: your newest photos first, one month under another.

Where the app keeps its files, and where the password goes:

| System | Start it | Its files | The password |
|---|---|---|---|
| **Windows** | Double-click `SynPhoNeo.exe`. | `%APPDATA%\io.github.lsj5031.synphoneo\` | Windows Credential Manager |
| **macOS** | Open `SynPhoNeo.app`. The first launch needs **right-click → Open**, because the app is ad hoc signed, not notarized. | `~/Library/Application Support/io.github.lsj5031.synphoneo/` | Keychain |
| **Linux** | Run the `SynPhoNeo` file in the build folder. | `~/.local/share/io.github.lsj5031.synphoneo/`, or the same folder under `$XDG_DATA_HOME` | Secret Service (GNOME Keyring, KWallet). With no keyring the app asks for the password at each start. |

Those files hold the NAS address, the encrypted session, the thumbnail cache and your
last view. The password is in none of them. To point the app at another NAS or account,
use **切换账号** (switch account) in the top right.

## What you will do with it

**Browse the timeline.** Months have their own header, and the header stays under the
toolbar while you scroll through that month. The year rail is on the right: put the
pointer over the grid and it opens, listing the years; drag it to fly through the years.

**Jump to a month.** Press `M`, or click the month box, and type the month any way you
think of it: `2023`, `2023-3`, `3-2023` or `3`. The box shows where Enter will land
before you press it.

**Open an album.** **相册** (albums) lists your albums with their covers and counts;
open one and its photos are grouped by month, with the same month jump. Each album
remembers its own sort order.

**Browse by folder.** **文件夹** (folders) opens a tree on the left. One level loads at
a time, and each folder shows how many photos it holds. Pick a folder and the grid shows
its photos, subfolders included.

**Narrow the grid with filters.** **筛选** (filter) offers the camera, the lens, the type
(photos or videos) and, when your library has them, tags. Pick values and the grid
follows at once. **清空** (clear) puts the whole library back. Under a date sort the
months and the year rail narrow with the filter.

**Sort.** The sort menu offers shooting time (newest or oldest first) and file name
(A→Z or Z→A). A file-name order has no months, so that grid is one long run.

**Search.** `/` or the magnifier opens the search box. **Search looks at the file name
of each photo** — the name the camera or the phone gave it, for example
`sample_20261211_150028.jpg`. A word matches if the name contains it, and case does not
matter. A word of digits only works too (`2026`). This is not a content search: it does
not look at what is in the picture. While the NAS searches, the grid says **搜索中…**
(searching); a real library takes a few seconds to answer. **清空** (clear) returns to
the timeline.

**Look at one photo.** Click it: the lightbox shows the photo large, with its name, its
place in the grid and a line of shooting details. `←` `→` move through the photos,
`+` `−` zoom, `0` goes back to 1:1, `I` hides or shows the details line, `Esc` closes.
Videos play in the lightbox with sound.

**Change the thumbnail size.** **缩略图：小 / 中 / 大** (small / medium / large) fit more
or fewer photos in a row. The photo you were looking at stays in view.

### Keyboard shortcuts

| Key | Does |
|---|---|
| `Ctrl+K` | Command palette — every action, by name |
| `?` | This list, in the window |
| `/` | Search box |
| `M` | Jump to a month |
| `R` | Refresh the grid |
| `←` `→` `↑` `↓` | Move the selection |
| `Enter` | Open the selected photo |
| `Home` / `End` | First photo / last tile |
| `PageUp` / `PageDown` | Up or down one screen |
| `←` `→` | Previous / next photo, in the lightbox |
| `+` `−` / `0` | Zoom in or out / back to 1:1 |
| `I` | Shooting details, in the lightbox |
| `Esc` | Back one step — close the lightbox, the panel, the menu |

### The interface is in Chinese

| Chinese | English |
|---|---|
| 全部照片 / 相册 / 文件夹 | All photos / albums / folders |
| 筛选 / 清空 | Filter / clear |
| 搜索文件名 | Search file names |
| 缩略图：小 / 中 / 大 | Thumbnails: small / medium / large |
| 拍摄时间 / 文件名 | Shooting time / file name |
| 相机 / 镜头 / 类型 / 标签 | Camera / lens / type / tag |
| 照片 / 视频 | Photos / videos |
| 清空所有筛选 | Clear all filters |
| 切换账号 | Switch account |
| 设置 | Settings |
| 排序 / 刷新 | Sort / refresh |
| 更多工具 | More tools |
| 命令面板 / 快捷键 | Command palette / keyboard shortcuts |
| 撤销 | Undo |
| 未知日期 | Unknown date |
| 信息 | Info (the photo's EXIF) |
| 关闭 | Close |
| 登录 | Log in |
| 登录账号 / DSM 密码 | Login account / DSM password |
| 记住这台 NAS 的密码 | Remember this NAS's password |
| 选择账号 / 使用另一个账号 | Choose an account / use another account |
| 验证 | Verify (the 6-digit code) |

## Screenshots

![The timeline: one month's photos under its header, the year rail on the right](docs/screenshots/01-timeline.png)

**The timeline.** A month's photos under its header, with the year rail on the right.

![The album list](docs/screenshots/02-albums.png)

**Albums.** Your albums, each with its cover and its photo count.

![An album grouped by month](docs/screenshots/03-album-months.png)

**An album, grouped by month.** The month header stays under the toolbar while the
grid scrolls.

![The month jump, landed on a month in an album](docs/screenshots/04-month-jump.png)

**The month jump.** The box takes a month the way a person writes it; once the jump
lands, it names the month on screen.

![One photo in the lightbox](docs/screenshots/05-lightbox.png)

**The lightbox.** One photo large, with its name, its place and the controls.

![The details line under a photo](docs/screenshots/06-details.png)

**Details.** The line under a photo: its name, which carries the capture time, and its
size.

![The sign-in screen](docs/screenshots/07-login.png)

**The first run.** The NAS address, the account and the password. No account is saved
yet on a first run, so the account picker is not shown.

These pictures come from this app, at its real window size, on a sample library of
freely licensed photos (Unsplash and CC0).

## Troubleshooting

**「连不上 NAS（…），检查地址」 — the app cannot reach the NAS**
The address or the port is wrong, or the PC cannot see the NAS. A NAS answers on `5000`
for plain HTTP and on `5001` for HTTPS; the wrong one fails here. If your NAS uses
another port, type it after the colon.

**Certificate errors on an `https://` address**
This version cannot skip a certificate check, so a NAS with its own (self-signed)
certificate will not connect over `https://`. Two ways out:

- Use the plain HTTP address, `http://192.168.1.10:5000`. The app tells you that the
  password will cross your network unencrypted and asks you to confirm. That is
  acceptable on a home LAN only.
- Better: give the NAS a certificate your PC trusts — for example from a certificate
  authority of your own, with its root installed on Windows — and keep using `https://`.

**「会话已失效」 or the password box comes back**
The NAS ended the session (it does that after a while, or after a restart of DSM). Type
the password again; your place in the library is kept.

**「需要两步验证码」 / 「验证码不对」 — two-factor problems**
Enter a fresh code. A code is valid for about 30 seconds, so if it fails, wait for the
next one and try again.

**「这个账号没有 Photos 权限」**
The DSM account is fine but may not open Synology Photos. Give it access in DSM under
**Control Panel → User & Group → Edit → Applications** or in the Synology Photos
settings, then sign in again.

**「这个 IP 被 NAS 封了」**
Too many failed sign-ins. Unblock the PC in DSM under **Control Panel → Security →
Account → Block List** (or the Auto Block list), then try again.

**Photos load but thumbnails are still arriving**
Normal on the first pass. The app asks the NAS for each picture you can see and keeps
it on disk. Scrolling back through the same month afterwards is fast. **设置**
(settings) shows the thumbnail cache and can clear it.

**Where are the logs?**
`%APPDATA%\io.github.lsj5031.synphoneo\logs\app.log` on Windows; the same `logs/app.log`
in the folder the table above gives for your system. The app opens no console window.

## What it will not do

| | |
|---|---|
| ✅ Browse, search by name, filter, sort, view photos and videos | |
| ❌ Upload, edit, delete, share or download your photos | |
| ❌ Create albums or tags, or change anything in the library | |
| ❌ Replace Synology Photos — it complements it | |

Your existing Synology Photos app keeps working exactly as before. SynPhoNeo is a faster
window onto the same library.

**Not supported, on purpose:** the shared space of a NAS (`SYNO.FotoTeam`) is not shown;
only the account's own library. Filtering by person, star rating or EXIF value is not
offered, because this version cannot verify the NAS's answer for those. Albums cannot be
filtered by date on this DSM build.

## A note on security

SynPhoNeo is made for your own network. Please keep it there.

- The app sends your DSM password to your NAS, and it keeps the session (not the
  password) encrypted in its own folder. Your system's key store holds the password.
- Over plain `http://` the password crosses your network unencrypted. That is normal on
  a home LAN and is not safe over the internet. Do not expose DSM to the internet for
  this app; use a VPN if you need to reach it from outside.
- The app only reads. It never asks the NAS to change, move or delete a photo.

## Installing from source

See [`client-nsh/docs/install.md`](client-nsh/docs/install.md) (Chinese) for the build
and packaging script, and [`README-nsh.md`](README-nsh.md) for the development notes.

`bash client-nsh/scripts/package.sh` packages for the system it runs on and writes one
zip to `client-nsh/dist/`. It needs the nsh toolchain, and on Linux also GTK 4.14 or
later, Pango and WebKitGTK 6.0. The steps for a Mac and for Linux are in
[`client-nsh/docs/verify-platforms.md`](client-nsh/docs/verify-platforms.md).
