# SynPhoNeo

[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

A faster way to browse the photos on your Synology NAS.

![A 19-second tour: a scroll, the year rail, a month jump, the lightbox, a folder
search](docs/demo/synphoneo-demo.webp)

**A 19-second tour, 24 fps** — a scroll through a year with the year rail opening over
the moving grid, a typed month jump, the lightbox with two page turns, and a folder
search that narrows the grid. The picture above is the WebP GitHub renders inline,
1200 px wide and 20 MB; the [MP4](docs/demo/synphoneo-demo.mp4) is the recording at the
window's own size, 2560 × 1520, 19.7 MB.

![A short album: the covers, one album's grid, a photo, two page turns](docs/demo/synphoneo-album.webp)

**One album in ten seconds** — the covers, an album's own grid, one photo and two page
turns. The inline picture is 1200 px and 5.4 MB; the
[MP4](docs/demo/synphoneo-album.mp4) is 2560 × 1520, 3.4 MB.

SynPhoNeo is a private, read-only web app for **Synology Photos**. It shows your
whole library as a fast, scrollable photo grid with a timeline, and it stays
responsive on large libraries — it has been developed and measured against a
seeded library of 20,000+ photos.

It runs entirely on your own hardware. Your photos never leave your LAN, and
nothing is uploaded anywhere.

> **The interface is in Chinese.** Every button and label is Chinese. There's a
> translation table in [Using it](#using-it) below.

---

## What it can do

- **Fast photo grid** — scroll through your whole library; only what's visible
  gets loaded, so huge libraries stay responsive.
- **Timeline** — photos are grouped by month, with a year rail down the side. The
  rail opens as soon as the pointer is anywhere over the grid, and each year is as
  tall as its share of the photos; drag it to jump around.
- **Search and filters** — search by keyword, or narrow down by date, person,
  camera, lens, tag, star rating, folder, and photo/video type. Filters combine;
  keyword search uses its own mode and temporarily disables the other conditions.
- **Folder view** — browse by folder with a lazy-loading tree, for when you
  think in files rather than dates.
- **Lightbox** — click any photo to see it full size, with EXIF details, and
  arrow-key navigation that loads the next photo as you reach the edge.
- **Video and Live Photos** — videos play in the lightbox; iPhone Live Photos
  show as a single photo that plays its video part when opened. Native video
  controls let you seek, pause, and turn on sound.
- **Slideshow** — press play in the lightbox for a hands-free show with 3, 5, or
  10 seconds per photo.
- **Personal and shared spaces** — switch between your own library and shared
  libraries your account can see.
- **Remembers where you were** — reopen the browser and it restores your view,
  scroll position, filters, and density.

## Screenshots

A short tour, in the order you meet the app.

![The timeline: one month's photos under its header, the year rail on the right](docs/screenshots/01-timeline.png)

**The timeline.** A month's photos under its header, with the year rail on the right
(take the pointer over the grid and it lists the years).

![The album list](docs/screenshots/02-albums.png)

**Albums.** Your albums, each with its cover and its count.

![An album grouped by month](docs/screenshots/03-album-months.png)

**An album, grouped by month.** The month header stays under the toolbar while the
grid scrolls, and the toolbar has a box to jump to a month.

![The month jump, landed on a month in an album](docs/screenshots/04-month-jump.png)

**The month jump.** The box takes a month in any shape a person writes it, and
clears itself once the jump lands.

![One photo in the lightbox](docs/screenshots/05-lightbox.png)

**The lightbox.** One photo large, with its name, its place in the album and the
controls.

![The details line under a photo](docs/screenshots/06-details.png)

**Details.** The details line under a photo: its name, which carries the capture
time, and its size.

![The sign-in screen, with the account picker](docs/screenshots/07-login.png)

**Signing in.** The NAS address, the account and the password. This is a first
run: the account list has none saved yet.

The screenshots come from the native Windows client, at the real window size, on
a sample library of freely licensed photos (Unsplash and CC0). They are not the
author's photos. They are taken by the app itself: `client-nsh/scripts/visual.sh`
regenerates the whole set (see [docs/screenshots/README.md](docs/screenshots/README.md)).

## What it will not do

Being straight with you up front — SynPhoNeo is **read-only**:

| | |
|---|---|
| ✅ Browse, search, filter, view | |
| ❌ Upload, edit, delete, or share photos | |
| ❌ Manage albums or tags | |
| ❌ Replace Synology Photos — it complements it | |

Your existing Synology Photos app keeps working exactly as before. SynPhoNeo is
just a faster window onto the same library.

---

## Native client (Windows)

`client-nsh/` is a native Windows client for the same Synology Photos library: a
Win32 window written with Native Shell, separate from the Docker app in `web/`
and `gateway/`. It keeps the DSM password in the OS credential store (Windows
Credential Manager) and the session encrypted on disk, so a restart signs in
without asking for the password again.

The screenshots above are this client's. Each grid keeps its own sort order, and
the sort menu puts a tick on the current choice.

## Requirements

- A **Synology NAS** with the **Synology Photos** package installed and a
  library already in it
- A DSM account that has the **Synology Photos** permission (read access is
  enough)
- **Docker** on the machine that will run the app — typically the NAS itself
  (Container Manager), a Mac, a Linux box, or a Raspberry Pi

You do **not** need Node.js or pnpm for the Docker route. (If you'd rather
build from source, see [`docs/OPERATIONS.md`](docs/OPERATIONS.md).)

---

Historical NAS measurements used a DS420j; recorded DSM/version details and
accepted timing deviations are in [the dated acceptance report](docs/ACCEPTANCE.md).
Those figures are not current-build benchmarks.

## Quick start

### 1. Build the image

From a checkout of this repository:

```sh
docker build -t synphoneo:latest .
```

This takes a few minutes the first time. You can build on another Docker host
and transfer the image to a compatible NAS instead of compiling there:

```sh
# Build machine (choose the target Docker host's CPU architecture):
docker buildx build --platform linux/arm64 --load -t synphoneo:latest .
docker save -o synphoneo.tar synphoneo:latest
# Copy synphoneo.tar to the target, then run there:
docker load -i synphoneo.tar
```

Use `linux/amd64` for an x86 target. The target must support Docker/Container
Manager; a NAS can also serve only as the Photos backend while SynPhoNeo runs
on another computer. There is currently no published registry image.

### 2. Note your NAS address

You need the web address of your NAS, including the port. It's shown in DSM
under **Control Panel → Logged-in Users / Login Portal → DSM port**, and
usually looks like one of:

- `http://192.168.1.10:5000` — if your NAS has no HTTPS certificate
- `https://192.168.1.10:5001` — the DSM default, usually with a self-signed
  certificate

### 3. Run it

Pick a port that's free on this machine. `3180` below is an example — any
unused port works, as long as both numbers match.

```sh
docker run -d --name synphoneo \
  -p 3180:3180 \
  -e PORT=3180 \
  -e NAS_URL="http://192.168.1.10:5000" \
  -e SESSION_SECRET="$(openssl rand -hex 32)" \
  synphoneo:latest
```

Replace the address with yours. If your NAS uses a self-signed HTTPS
certificate, add one more line before the image name:

```sh
  -e NAS_TLS_INSECURE=true \
```

`SESSION_SECRET` keeps your login session signed. Generating a fresh random one
each time is fine and is the safest option — it just means everyone gets logged
out if the container is recreated.

> **Only your NAS address goes here.** Your account and password are *not* part
> of the command — you type them into the web page on the next step. That's
> deliberate: credentials are never baked into a container image.

### 4. Open it

Go to `http://<this-machine>:3180` — for example `http://192.168.1.20:3180` if
the Docker host is at that address.

To confirm it's healthy before you open a browser:

```sh
curl -sf http://localhost:3180/health
```

### 5. Log in

Sign in with your **DSM account and password** — the same ones you use for the
NAS itself. If that account has two-factor authentication switched on, a
verification code field appears; enter a current code from your
authenticator app. Ticking **「记住此设备」** ("remember this device") means you
only need the code once every 30 days or so.

---

## Using it

A few pointers to get comfortable, then just explore.

**Start here:** the timeline is the home view. Drag the year rail on the side to
jump through your library, and the month ticks to jump within a year.

**Filters** live in the bar across the top. Open a dimension's popover and pick
values; changes apply automatically. They combine, so you can ask for "2019, shot on this lens,
tagged beach". **清空筛选** ("clear filters") resets everything.

The timeline also has **全部 / 照片 / 视频** ("All / Photos / Videos") buttons.
Your type selection is remembered across reloads. Keyword search temporarily
ignores it, and leaving keyword search restores the selection.

**Translations** for the labels you'll meet:

| Chinese | English |
|---|---|
| 个人 / 共享 | Personal / Shared |
| 日期 | Date |
| 人物 | Person |
| 相机 | Camera |
| 镜头 | Lens |
| 标签 | Tag |
| 评分 | Rating (stars) |
| 文件夹 | Folder |
| 相册 | Album — *not available on this DSM build, see limitations* |
| 播放 / 循环 | Play / Loop |
| 重试 / 跳过 | Retry / Skip |
| 清空 / 清空筛选 | Clear / Clear filters |
| 记住此设备 | Remember this device |

**Keyboard shortcuts:**

| Key | Does |
|---|---|
| `/` | Jump to the search box |
| `Esc` | Close whatever is open |
| `←` `→` | Previous / next photo in the lightbox |
| `Space` | Play or pause the slideshow |
| `i` | Show or hide the EXIF line in the lightbox |

---

## Known limitations

Being honest about what isn't finished, so you don't waste time on it:

- **Albums can't be filtered** on this DSM build. Synology's API accepts the
  request but silently ignores it, so the app hides the album filter entirely
  rather than showing you wrong results.
- **Videos may play at original quality** rather than a transcoded version,
  until Synology Photos itself has played/transcoded a given video once.
- **EXIF can't be filtered on.** You can filter by date, person, camera, lens,
  tag, folder and star rating. You cannot filter by focal length, aperture,
  shutter speed or ISO — EXIF is shown in the lightbox, but not filterable.
  The star-rating filter only appears if your library actually contains ratings.
- **It must be served from the root of a domain.** You can't put it at
  `example.com/photos/` — the app assumes it lives at `/`.
- **One instance serves one NAS.** The NAS address is fixed when the container
  starts, so a single instance can't cover two libraries. Run a second container
  on another port if you need that — two instances on one machine is untested.

The authoritative, item-by-item status is in
[`docs/IMPLEMENTATION-STATUS.md`](docs/IMPLEMENTATION-STATUS.md).

---

## Troubleshooting

**The container won't start, and the log mentions `NAS_URL`**
You didn't include `-e NAS_URL=...`. It's the only genuinely required setting.

**The log mentions `SESSION_SECRET`**
Production needs a resolved signing secret; persistence also needs a stable
secret. Supply `SESSION_SECRET` as in the quick start, or configure a persistent
`SESSION_SECRET_FILE`. Keep it stable when reusing the session store; see
[session persistence](docs/OPERATIONS.md#session-persistence).

**`连不上 NAS（...），检查网关配置` — "can't reach the NAS"**
The address in step 2 is wrong or unreachable from the Docker host. Check the
port, and remember a NAS on `5000` is plain HTTP while `5001` is HTTPS — using
the wrong one fails here. If you're running Docker on a different machine than
the NAS, make sure that machine can actually see the NAS on your network.

**Certificate errors on an HTTPS NAS**
Add `-e NAS_TLS_INSECURE=true`. This is the normal fix for a NAS with a
self-signed certificate, which is most of them. It means the connection isn't
verified, so only use it on a network you trust.

**"这个账号没有 Photos 权限" — account has no Photos permission**
Your DSM account is fine, but it hasn't been given access to Synology Photos.
Fix it in DSM under **Control Panel → Shared Folder** or the user's permission
settings, then log in again.

**"需要两步验证码" or "验证码不对" — two-factor problems**
Your account enforces 2FA. Enter a fresh code — they're only valid for about 30
seconds, so if it fails, wait for the next one. Tick **「记住此设备」** to avoid
this most days.

**"这个 IP 被 NAS 封了" — your IP is blocked**
Too many failed login attempts. Unblock it in the DSM control panel under
**Log Security / Block List**, then try again. Wait a few minutes first.

**"当前请求过多，请稍后重试" — too many requests**
The gateway or NAS is busy. Wait a few seconds and retry. Gateway queues are
bounded; see [concurrency details](docs/OPERATIONS.md) before changing limits.

**Photos load but thumbnails are slow at first**
Normal. The first pass asks the NAS for images and caches them; scrolling back
through is fast afterwards. Thumbnail caching is tunable — see
[`docs/OPERATIONS.md`](docs/OPERATIONS.md).

**The page won't load at all**
Confirm the container is running (`docker ps`), that the port really is
published, and that nothing else on the network is blocking that port. If you're
on a remote machine, `localhost` won't work — use the Docker host's LAN address.

**Updating to a new version**

```sh
docker rm -f synphoneo
docker build -t synphoneo:latest .
# re-run the docker run command from step 3
```

Removing the container loses your session, so you'll log in again. Your photos
are untouched — nothing was ever written to them.

---

## A note on security

SynPhoNeo is meant for your own network. Please keep it there.

The login page sends your **DSM password** to the app, and the app talks to your
NAS. Over plain HTTP — which is the default and totally normal on a home LAN —
that password crosses the network without encryption. That's fine on a network
only you can see. It's not fine over the open internet.

**Don't port-forward this to the internet.** If you need access from outside
your home, put it behind a real HTTPS reverse proxy or a VPN.

Two more things worth knowing:

- Your session cookie is `HttpOnly` (web pages can't read it) but is
  deliberately **not** marked `Secure`, so browsers will send it over plain
  HTTP. That's what makes local HTTP work at all.
- The thumbnail namespace cookie `spn_cns` is intentionally readable by the
  app to separate cached images between sessions. It is not a credential.
  `spn_session` and the remembered-device cookie `spn_did` are HttpOnly.
  Logout clears the session and namespace but keeps the 30-day device token.
  There is no in-app forget-device button; clearing site cookies removes the
  browser token, which is distinct from revoking NAS-side device approval.
  See the [cookie inventory](docs/OPERATIONS.md#session-persistence).
- The `/health` endpoint needs no login and reveals your NAS address. Harmless
  on a LAN; another reason not to expose the port.

The app never writes to your library, and it only ever calls read-only
Synology Photos API methods — that read-only allowlist is enforced in the
gateway before any request reaches the NAS.

---

## For developers

Setup, architecture, configuration reference, the full environment-variable
table, the test suites, and the login-error code map are in
[`docs/OPERATIONS.md`](docs/OPERATIONS.md).

- [`PRD.md`](PRD.md) — the product contract
- [`API_MAP.md`](API_MAP.md) — how Synology's API actually behaves, probed on real hardware
- [`docs/`](docs/) — implementation status, acceptance report, performance work

## Project status

Actively developed, pre-1.0 (`0.0.0`). Not yet published to a registry — build
the image yourself as shown above. Because it's a young project, please back up
your NAS configuration before pointing it at anything you care about.
