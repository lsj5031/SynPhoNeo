# SynPhoNeo

Read-only, fast photo-browsing web frontend for Synology Photos (product contract: `PRD.md`).

One Fastify gateway serves both the API and the built SPA; the gateway talks to
the NAS's official Synology Photos API with the account's credentials, keeps
the `sid` server-side, whitelists read-only methods only, maps responses to the
DTO contract (PRD §8.3), and enforces the NAS concurrency limits.

## Local development (PRD §14)

Requirements: Node 22, pnpm 11 (workspace: `gateway/`, `web/`, `tools/`).

```sh
pnpm install

# Gateway config — the NAS address/credentials are read from .env.nas (gitignored).
# Copy the template and fill in your NAS_URL / NAS_ACCOUNT / NAS_PASSWORD /
# NAS_TOTP_SECRET / NAS_TLS_INSECURE:
cp .env.nas.example .env.nas

# Dev servers (ports 3100 = gateway API, 3101 = web UI with /api proxied to 3100):
set -a; . ./.env.nas; set +a
PORT=3100 pnpm --filter synphoneo-gateway dev   # terminal 1
PORT=3101 pnpm --filter synphoneo-web dev       # terminal 2

# Build + production-style start (gateway serves web/dist when WEB_DIST_DIR is set):
pnpm build
PORT=3100 WEB_DIST_DIR=../web/dist node gateway/dist/main.js

# Tests — unit suites for all packages; the integration suite runs against the
# REAL NAS and needs .env.nas + reachability (single-fork, slow):
pnpm test
```

Login with the DSM account of the target Photos library; TOTP applies if the
account enforces 2FA (「记住此设备」 keeps the browser OTP-free for 30 days).

## End-to-end (browser) tests

A committed Playwright suite drives the REAL surface (the gateway behind the
vite dev server, or the built single-port server) and asserts against visible
results and failed requests: login, session expiry / inline re-login, logout,
filter apply/clear (including the debounce-dismissal case), shared-space
switching and the authenticated timeline boot. It supersedes the former
placeholder `web/test/integration/smoke.spec.ts`.

It needs the real gateway running behind the web server and a live NAS session,
so every spec SKIPS when no credentials are present — the default `pnpm test`
stays credential-free (CI-safe).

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
| `E2E_CHROME_PATH` | Browser binary override (defaults to the system Google Chrome — no Playwright download) | system Chrome |

One DSM login per campaign (a worker-scoped fixture logs in once and reuses the
session), per the account-protection discipline in `docs/PERF.md`.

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

`NAS_URL` and `SESSION_SECRET` (required when `NODE_ENV=production`, which the
image sets) fail fast with named startup errors when missing; `.env.nas` itself
is never copied into the image.

## Configuration — environment variables (PRD §8.5)

| Variable | Meaning | Default |
|---|---|---|
| `NAS_URL` | Base URL of the DSM host, e.g. `https://192.168.1.10:5001` (**required** — clear startup error when missing) | — |
| `NAS_TLS_INSECURE` | `true` skips TLS verification against the NAS self-signed certificate | `false` (strict verification) |
| `NAS_CA_FILE` | Path to a CA bundle used to verify the NAS certificate (alternative to `NAS_TLS_INSECURE`) | — (system trust) |
| `PORT` | HTTP port the gateway listens on (serves API + static web UI) | `3100` |
| `SESSION_SECRET` | Signing key for the gateway session + remembered-device cookies. **Required when `NODE_ENV=production`**; in dev an optional `SESSION_SECRET_FILE` supplies or persists one | — |
| `THUMB_CONCURRENCY` | Max in-flight gateway→NAS thumbnail calls | `8` |
| `LIST_CONCURRENCY` | Max in-flight gateway→NAS list/bucket/facet/count calls | `2` |
| `THUMB_CACHE_MB` | In-memory LRU cache of thumbnail bytes (D33); hits skip the NAS entirely. `0` disables | `64` |
| `FACET_TTL` | Facet cache TTL, seconds | `600` |
| `LOG_LEVEL` | Log verbosity (`debug`/`info`/`warn`/`error`) | `info` |

`SESSION_TTL` / `SESSION_MAX` (advanced) bound the in-memory session store;
`BUCKET_TTL` (default 30 s) bounds the timeline-bucket cache.

## Security note — HTTP transmits the password in plaintext (PRD §8.4 #8)

The login request POSTs your DSM account **password** to the gateway. Over a
plain-HTTP connection that password crosses the network **unencrypted** and can
be read by anything on the path. The DSM login itself may be HTTPS (NAS_URL
with `https://`), but the browser→gateway leg is what the user types into —
protect it with one of:

1. **HTTPS at the gateway** — terminate TLS in a reverse proxy in front of the
   container (example below), or
2. **Restrict the gateway to a trusted LAN** — never expose the plain-HTTP
   port to the internet or to untrusted networks.

## Reverse-proxy example (subpath + HTTPS termination; configuration only, not deployed)

```nginx
server {
  listen 443 ssl;
  server_name photos.example.com;

  ssl_certificate     /etc/nginx/certs/photos.example.com.crt;
  ssl_certificate_key /etc/nginx/certs/photos.example.com.key;

  # Serve the app under /synphoneo (container on 127.0.0.1:3180)
  location /synphoneo/ {
    proxy_pass http://127.0.0.1:3180/;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
  }
}
```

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
- **NAS 型号与 DSM/Photos 版本（验收报告输入）** — not discoverable by the
  read-only test account; recorded as pending user input in
  `docs/ACCEPTANCE.md`.

## Delivery artifacts

- `API_MAP.md` — official-API ground truth probed on a real NAS (version map,
  row shapes, filter semantics, error codes, decisions D17–D32).
- `docs/PERF.md` — perf-budget measurement procedures + recorded runs (PRD §1.1).
- `docs/ACCEPTANCE.md` — acceptance report: test conditions, budget outcomes,
  validation-area roll-up, deferred-manual checklist.
