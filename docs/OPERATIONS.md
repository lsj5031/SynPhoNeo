# SynPhoNeo — Operations and development

> **Historical record.** This document describes the web + gateway version, which was removed in `42a0cd5`. The `web/` and `gateway/` paths it names no longer exist; the app is now the native client in `client-nsh/`.

Technical reference for running and developing SynPhoNeo. If you just want to
install it and browse your photos, start with the top-level
[`README.md`](../README.md) instead.

Read-only, fast photo-browsing web frontend for Synology Photos (product
contract: [`PRD.md`](../PRD.md)).

One Fastify gateway serves both the API and the built SPA; the gateway talks to
the NAS's official Synology Photos API with the account's credentials, keeps the
`sid` server-side, whitelists read-only methods only, maps responses to the DTO
contract (PRD §8.3), and enforces the NAS concurrency limits.

## Local development (PRD §14)

Requirements: Node 22, pnpm 11 (workspace: `gateway/`, `web/`, `tools/`).

```sh
pnpm install

# The NAS address is read from .env.nas (gitignored). For the running gateway
# only NAS_URL is needed — the browser supplies the account and password at
# login. Copy the template and fill in NAS_URL (plus NAS_TLS_INSECURE if your
# NAS uses a self-signed certificate):
cp .env.nas.example .env.nas

# NAS_ACCOUNT / NAS_PASSWORD / NAS_TOTP_SECRET in the same file are consumed by
# the tools package and the integration / E2E suites, not by the gateway.

# Dev servers (ports 3100 = gateway API, 3101 = web UI with /api proxied to 3100):
set -a; . ./.env.nas; set +a
PORT=3100 pnpm --filter synphoneo-gateway dev   # terminal 1
PORT=3101 pnpm --filter synphoneo-web dev       # terminal 2

# Build + production-style start (gateway serves web/dist when WEB_DIST_DIR is set):
pnpm build
PORT=3100 WEB_DIST_DIR="$PWD/web/dist" node --env-file=.env.nas gateway/dist/main.js

# Unit suites for all packages (no NAS or credentials needed):
pnpm test

# Explicit live NAS suites, serialized across packages; needs .env.nas:
pnpm test:integration
```

`PORT` is honoured by both dev servers: the gateway reads it from the
environment, and `web/vite.config.ts` reads `process.env.PORT` for its own port
(falling back to 3101). The web dev server proxies `/api` **and** `/health` to
the gateway, defaulting to `http://localhost:3100`; point it elsewhere with
`VITE_PROXY_TARGET` (e.g. `VITE_PROXY_TARGET=http://localhost:3199` to run a
second web instance against a throwaway gateway without touching the main stack,
per VAL-AUTH-009).

Login with the DSM account of the target Photos library; TOTP applies if the
account enforces 2FA (「记住此设备」 keeps the browser OTP-free for 30 days).

## End-to-end (browser) tests

A committed Playwright suite drives the REAL surface (the gateway behind the
vite dev server, or the built single-port server) and asserts against visible
results and failed requests: login, session expiry / inline re-login, logout,
filter apply/clear (including the debounce-dismissal case), shared-space
switching and the authenticated timeline boot. It supersedes the former
placeholder `web/test/integration/smoke.spec.ts` (since removed).

It needs the real gateway running behind the web server and a live NAS session,
so every spec SKIPS when no credentials are present — the default `pnpm test`
stays credential-free. An all-skipped E2E run is not a passing browser validation.
The folder space-isolation case also skips when the library has no folder items;
inspect skip counts and reasons in the test output.

```sh
# Both dev servers must be running (see above) and the gateway reachable.
set -a; . ./.env.nas; set +a
E2E_NAS_ACCOUNT="$NAS_ACCOUNT" \
E2E_NAS_PASSWORD="$NAS_PASSWORD" \
  pnpm --filter synphoneo-web test:e2e
```

| Variable | Meaning | Default |
|---|---|---|
| `E2E_WEB_URL` | Surface under test | `http://localhost:3101` |
| `E2E_NAS_ACCOUNT` / `E2E_NAS_PASSWORD` | Required to run (absent → every spec skips) | — |
| `E2E_NAS_OTP` | Explicit two-step code; otherwise generated from `NAS_TOTP_SECRET` | — |
| `E2E_NAS_ACCOUNT_2` / `E2E_NAS_PASSWORD_2` | Optional second account for the account-switch journey | — |
| `E2E_NAS_OTP_2` | Explicit current OTP for the optional second account; no second-account TOTP-secret fallback | — |
| `E2E_CHROME_PATH` | Browser binary override (defaults to the system Google Chrome — no Playwright download) | system Chrome |

One DSM login per campaign (a worker-scoped fixture logs in once and reuses the
session), per the account-protection discipline in [`PERF.md`](PERF.md).

## Docker run

Build the image (verified with the colima daemon):

```sh
docker build -t synphoneo:latest .
```

Run the container on a spare port (the container serves web UI + API on the
single configured `PORT`; NAS connection settings are passed as env — never
baked into the image):

```sh
# NAS_URL (+ TLS flags) from .env.nas:
set -a; . ./.env.nas; set +a
docker run -d --name synphoneo \
  -p 3180:3180 \
  -e PORT=3180 \
  -e NAS_URL="$NAS_URL" \
  -e NAS_TLS_INSECURE="${NAS_TLS_INSECURE:-false}" \
  -e SESSION_SECRET="$(openssl rand -hex 32)" \
  synphoneo:latest
curl -sf http://localhost:3180/health
```

The image sets `NODE_ENV=production`, which requires a resolved session secret.
The example supplies `SESSION_SECRET`; alternatively configure a stable, writable
`SESSION_SECRET_FILE` on persistent storage. The entry point defaults that file
to `.fixtures/dev-session-secret` relative to the package parent, so container
deployments should set explicit mounted paths. `NAS_URL` and a missing resolved
secret fail fast with named startup errors;
`.env.nas` itself is never copied into the image. The image also sets
`WEB_DIST_DIR=/app/web/dist` and declares `EXPOSE 3100`, so overriding `PORT`
requires overriding the published port to match (as above).

`/health` needs no authentication and returns `{ ok, nasUrl }` — the `nasUrl`
field feeds the login page's non-editable NAS address display (PRD §5.1 #1,
decision D17). It therefore discloses your NAS address to anything that can
reach the port; see the security note below.

## Configuration — environment variables (PRD §8.5)

| Variable | Meaning | Default |
|---|---|---|
| `NAS_URL` | Base URL of the DSM host, e.g. `http://192.168.1.10:5000` or `https://192.168.1.10:5001` (**required** — clear startup error when missing) | — |
| `NAS_TLS_INSECURE` | `true` skips TLS verification against the NAS self-signed certificate | `false` (strict verification) |
| `NAS_CA_FILE` | Path to a CA bundle used to verify the NAS certificate (takes precedence over `NAS_TLS_INSECURE`; a supplied CA always enables strict verification) | — (system trust) |
| `PORT` | HTTP port the gateway listens on (serves API + static web UI) | `3100` |
| `WEB_DIST_DIR` | Directory of the built SPA, absolute or relative to the process working directory; unset means API only; a missing `index.html` warns and leaves API-only mode | — (API only) |
| `SESSION_SECRET` | Signing key for the gateway session + remembered-device cookies. Takes precedence over `SESSION_SECRET_FILE`; production requires a resolved secret from either source | — |
| `THUMB_CONCURRENCY` | Max aggregate in-flight gateway→NAS media calls (thumbnails plus originals/video) | `8` |
| `LIST_CONCURRENCY` | Max in-flight gateway→NAS list/bucket/facet/count calls | `2` |
| `THUMB_CACHE_MB` | In-memory LRU cache of thumbnail bytes (D33); hits skip the NAS entirely. `0` disables | `64` |
| `FACET_TTL` | Facet cache TTL, seconds | `600` |
| `NODE_ENV` | `production` requires a resolved session secret | unset locally; `production` in Docker |
| `SESSION_SECRET_FILE` | Persistent secret file used when `SESSION_SECRET` is absent | entry point: repository `.fixtures/dev-session-secret`; set an explicit mounted container path |
| `SESSION_STORE_FILE` | Encrypted session snapshot; one gateway writer per file | entry point: repository `.fixtures/sessions.enc`; set an explicit mounted container path |
| `BUCKET_TTL` | Gateway bucket-cache lifetime, seconds | `30` |
| `SESSION_TTL` | Sliding session idle lifetime, seconds | `86400` |
| `SESSION_MAX` | Maximum retained sessions | `1000` |
| `LOG_LEVEL` | Log verbosity (`debug`/`info`/`warn`/`error`) | `info` |

Each list/media/long-stream semaphore has a FIFO queue of at most 200 waiting
requests; overflow returns 503. The Undici pool allows at most 64 connections.
Long streams also pass a gate of `max(1, THUMB_CONCURRENCY - 2)` before aggregate
media admission, reserving two slots for thumbnails at the default capacity.
Higher concurrency can overload a slow NAS; measure queue wait and upstream
latency before tuning it rather than assuming higher limits reduce delays.

Performance CLI configuration is separate from gateway configuration:

| Variable | Meaning |
|---|---|
| `SPN_PERF_CHROME` | Override the Chrome executable used by the measurement runner |
| `SPN_SESSION_COOKIE` | Existing authorized gateway session cookie; a credential, never commit or log it |

See the [performance runner guide](../tools/src/perf/README.md) for the remaining
campaign inputs, defaults, and session handling.

## HTTP deployment and security (PRD §8.4 #8)

Plain HTTP is supported. The session cookie is `HttpOnly` and intentionally has
no `Secure` attribute so browsers send it over HTTP. The login request also
posts your DSM account **password** to the gateway; over HTTP, both the password
and session cookie cross the network unencrypted. Keep the gateway on a trusted
LAN and do not expose its HTTP port to the internet or untrusted networks.

The unauthenticated `/health` route additionally returns `nasUrl` (see Docker
run above), so treat the port as internal even on a LAN.

The browser→gateway connection is separate from the gateway→NAS connection;
`NAS_URL` may still use HTTPS even when you access SynPhoNeo over HTTP.

## Optional HTTP reverse-proxy example (root path; configuration only)

```nginx
server {
  listen 80;
  server_name photos.example.lan;

  # Serve SynPhoNeo at the site root (container on 127.0.0.1:3180).
  location / {
    proxy_pass http://127.0.0.1:3180;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
  }
}
```

Subpath hosting (for example `/synphoneo/`) is not supported: the built SPA
uses root-relative asset, API, and health paths.

## Login error reference

The gateway maps NAS auth codes to fixed copy (PRD §5.1, `gateway/src/errors.ts`).
This is the fastest way to diagnose a login that appears to fail:

| Shown in the UI | Meaning / fix |
|---|---|
| 账号或密码不对 | Wrong DSM account or password. |
| 这个账号没有 Photos 权限 | The account exists but lacks the Synology Photos permission — grant it in DSM. |
| 这个账号被停用了 | The DSM account is disabled. |
| 需要两步验证码 / 这个账号强制两步验证，请填验证码 | The account enforces 2FA; enter a current TOTP code. |
| 验证码不对 | The TOTP code was wrong or expired — wait for the next one. |
| 这个 IP 被 NAS 封了 | Too many failed attempts; unblock the IP in the DSM control panel. |
| 连不上 NAS（…），检查网关配置 | The gateway cannot reach `NAS_URL` — check host, port, and protocol. |
| 登录已过期，请重新登录 | The NAS session lapsed; the UI offers an inline re-login that keeps your grid, scroll, and filters. |
| 当前请求过多，请稍后重试 | The NAS concurrency limit was hit; retry shortly. |

## User-manual checklist (deferred, not auto-validated)

These paths could not be exercised by the mission's automated validation —
verify them manually against your own library:

- **共享空间（shared space）浏览** — the test account has no shared-space
  permission (every `SYNO.FotoTeam.*` call answers 801, which the gateway maps
  to honest empty results). With a real account that HAS shared content: switch
  「共享」 in the top bar and confirm timelines, folders and facet popovers show
  the shared library's data.
- **人物（person/face）筛选** — the synthetic test library has no faces. With a
  library that has named people: open the 「人物」 popover, select a person, and
  confirm only that person's photos remain (names must match the official
  Photos UI).
- **实况照片（Live Photos）** — the seeded live-photo pairs never merge on the
  test build (no real iOS pairing metadata). With real iOS live photos: a live
  pair shows ONE grid cell with the live badge, and the lightbox plays the
  video part.
- **官方播放器转码后的视频画质阶梯** — on the test build no video was
  transcoded, so Streaming always fell back to the original MP4 download. After
  the official player has transcoded a video at least once, `/api/video/:id`
  serves the Streaming rendition.
- **30 天「记住此设备」过期** — the remembered-device cookie lifetime was not
  aged through; after ~30 days the next login should ask for TOTP again.

## Performance development

The current scheduling, cancellation, media and cache changes are documented in
[`PERFORMANCE-IMPLEMENTATION.md`](PERFORMANCE-IMPLEMENTATION.md).
The next experiments, measurement gates, and stable local preview setup are in
[`PERFORMANCE-NEXT.md`](PERFORMANCE-NEXT.md).
[`PERF.md`](PERF.md) retains historical measurements; do not treat those
numbers as acceptance for the current build. New campaigns use explicit inputs
from [`../tools/src/perf/README.md`](../tools/src/perf/README.md).

`pnpm build` emits gzip and Brotli sidecars for fingerprinted JS/CSS. The gateway
serves these when the client accepts them, with immutable asset caching; HTML
remains revalidatable. Normal `pnpm test` needs neither Chrome nor NAS credentials.
The sidecars are the actual compressed files sent over HTTP; Vite's printed
gzip estimate is a different measurement. Inspect `.gz` and `.br` byte sizes
for a particular build; do not replace historical estimates with new totals.
Brotli is preferred when supported by the client's encoding negotiation.

Local browser tests for the measurement runner are explicit:

```sh
pnpm --filter synphoneo-tools test:perf-browser
```

The separate **built-app fixture smoke** requires system Chrome (or
`E2E_CHROME_PATH`) but no credentials or NAS. From the repository root:

```sh
pnpm --filter synphoneo-web build
pnpm --filter synphoneo-web test:smoke
```

It serves the production frontend on a temporary loopback port, intercepts API
DTOs, and checks 18 browsing assertions. The report and screenshot are written
to a unique temporary directory printed on completion. This reproduces the
fixture smoke cited in the performance reports; `test:e2e` is the separate
live-NAS suite. Neither fixture suite establishes live-NAS acceptance.

## Delivery artifacts

The [documentation consistency resolution](DOC-CONSISTENCY-RESOLUTION.md) records
the latest documentation/startup checks and their limits; dated reports below
retain their original measurements.

- [`IMPLEMENTATION-STATUS.md`](IMPLEMENTATION-STATUS.md) — implemented, deferred, and API-only PRD
  features for this release.
- [`../API_MAP.md`](../API_MAP.md) — official-API ground truth probed on a real NAS (version map,
  row shapes, filter semantics, error codes, decisions D17–D32).
- [`PERF.md`](PERF.md) — perf-budget measurement procedures + recorded runs (PRD §1.1).
- [`ACCEPTANCE.md`](ACCEPTANCE.md) — acceptance report: test conditions, budget outcomes,
  validation-area roll-up, deferred-manual checklist.
- NAS model and DSM version are user-supplied in the historical acceptance
  conditions; the installed Photos package version was not separately recorded.

## Session persistence

The gateway entry point persists encrypted sessions in `.fixtures/sessions.enc` and a stable signing/encryption secret in `.fixtures/dev-session-secret`. Override with `SESSION_STORE_FILE` and `SESSION_SECRET_FILE` (or `SESSION_SECRET`). Keep both stable across restarts; for containers, mount persistent storage and set these paths inside it. The session store supports a single gateway process. Passwords are never stored. Logout removes the persisted session; idle expiry remains 24 hours by default (`SESSION_TTL`), and NAS-side expiry can still require login. Activity is checkpointed at most once a minute and on graceful shutdown. Changing the secret requires removing the old encrypted session file and logging in again.

“Remember this device” remembers NAS two-factor approval; it does not extend a NAS session's lifetime. Login and thumbnail-namespace cookies persist across browser restarts. Their lifetime follows `SESSION_TTL` (24 hours by default), renewed on successful authenticated metadata requests. Existing cookies are upgraded on the next such request; logout clears both.

| Cookie | Purpose | Script-readable | Lifetime / logout |
|---|---|---|---|
| `spn_session` | Signed gateway session credential | No (`HttpOnly`) | Sliding `SESSION_TTL`; cleared by logout |
| `spn_cns` | Opaque thumbnail cache namespace; grants no authority | Yes, intentionally | Follows the session; cleared by logout |
| `spn_did` | Signed remembered NAS device token | No (`HttpOnly`) | 30 days; survives logout |

All three use `SameSite=Lax` and `Path=/`; none sets `Secure`, allowing the
supported plain-HTTP local deployment. Logout does **not** forget remembered
2FA approval. There is no in-app forget-device control: clearing site cookies
removes this browser's token, but does not establish NAS-side revocation of a
previously issued device approval. A remembered device still needs the account
password; it is not a persistent logged-in session.

## Slideshow

Open a photo in the current timeline/filter or folder results and press **播放** in the lightbox (Space toggles play/pause). Choose 3, 5, or 10 seconds per loaded photo; videos play once and advance on completion. Playback follows the existing result order and stops at the end unless **循环** is enabled. Arrow navigation, switching to a hidden tab, or a media failure pauses playback. Failed media exposes **重试** / **跳过** controls. Closing the lightbox clears playback timers.

Videos expose native seek, pause, volume and fullscreen controls. Pausing a video
also pauses slideshow advancement. Opening the viewer focuses the modal itself
so Space starts the slideshow; focused buttons and native video controls retain
their own keyboard behavior. Hidden-tab return does not restart playback.

The viewer and inline re-login use native modal dialogs. The background is inert,
re-login opens above the viewer, and closing the viewer restores its trigger when
that element still exists. Selected and speculative metadata/EXIF demand releases
on navigation, hide or close without cancelling another active consumer's load.
