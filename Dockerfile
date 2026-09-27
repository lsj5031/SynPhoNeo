# ---> builder: install + build web + gateway (architecture §8)
FROM node:22-slim AS builder
WORKDIR /app

# pnpm via corepack (repo pins pnpm 11; TypeScript pinned 5.9.3 per PRD §13 D16)
RUN corepack enable && corepack prepare pnpm@11.1.0 --activate

# Manifests first for layer caching
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY gateway/package.json gateway/package.json
COPY web/package.json web/package.json
COPY tools/package.json tools/package.json
RUN pnpm install --frozen-lockfile

# Sources + production builds (web/dist + gateway/dist)
COPY . .
RUN pnpm -r build

# Pruned production gateway (prod deps + dist, no devDeps)
RUN pnpm --filter synphoneo-gateway --prod deploy --legacy /app/prod-gateway

# ---> runtime: minimal Node 22 + prod gateway + web/dist on one port
FROM node:22-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app

COPY --from=builder /app/prod-gateway /app
COPY --from=builder /app/web/dist /app/web/dist

ENV WEB_DIST_DIR=/app/web/dist
ENV PORT=3100
EXPOSE 3100

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://localhost:'+(process.env.PORT||'3100')+'/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"

# Config comes from the environment at run time (never baked in):
#   NAS_URL, NAS_TLS_INSECURE / NAS_CA_FILE, PORT, SESSION_SECRET (or a persistent
#   SESSION_SECRET_FILE), SESSION_STORE_FILE, THUMB_CONCURRENCY, LIST_CONCURRENCY, FACET_TTL, LOG_LEVEL.
# Missing NAS_URL / resolved session secret fail fast. Use explicit mounted
# secret/store paths for persistence; see docs/OPERATIONS.md.
CMD ["node", "dist/main.js"]
