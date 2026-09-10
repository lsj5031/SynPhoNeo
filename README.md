# SynPhoNeo

Read-only, fast photo-browsing web frontend for Synology Photos (product contract: `PRD.md`).

> Deployment note (M4 docker-deploy): this README currently covers Docker run +
> reverse-proxy. The full README per PRD §14 (env table, HTTP plaintext-risk
> warning, local dev setup, user-manual checklist) is completed by
> `final-delivery` (VAL-DEL-005).

## Docker run

Build the image (colima daemon):

```sh
docker build -t synphoneo:latest .
```

Run the container on a spare port in `3100–3199` (example: host `3180` → container
`3180`; the container serves web UI + API on the single configured `PORT`):

```sh
# NAS_URL (+ TLS flags) from .env.nas — never baked into the image.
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

Required config (clear named startup error when missing): `NAS_URL`,
`SESSION_SECRET` (when `NODE_ENV=production`, which the image sets).
Tunables: `NAS_TLS_INSECURE`, `NAS_CA_FILE`, `THUMB_CONCURRENCY=8`,
`LIST_CONCURRENCY=2`, `FACET_TTL=600`, `LOG_LEVEL`.

## Reverse-proxy example (PRD §14 — configuration only, not deployed)

Subpath + HTTPS termination with nginx (copy-pasteable starting point; adjust
hostnames/cert paths):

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
