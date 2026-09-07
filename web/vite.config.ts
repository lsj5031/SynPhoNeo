import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const port = Number(process.env.PORT)
// VAL-AUTH-009 recipe: point a dev web instance at a throwaway gateway on a
// spare port (3100–3199) without touching the main stack. Default = the
// services.yaml gateway on 3100.
const proxyTarget = process.env.VITE_PROXY_TARGET ?? 'http://localhost:3100'

export default defineConfig({
  plugins: [react()],
  server: {
    port: Number.isInteger(port) && port > 0 ? port : 3101,
    proxy: {
      // Gateway dev server (services.yaml): /api/* → Fastify on 3100, plus
      // /health (the login page's NAS address display, D17 — outside /api/*
      // so it needs its own rule; in production the gateway serves the SPA).
      '/api': {
        target: proxyTarget,
        changeOrigin: true,
      },
      '/health': {
        target: proxyTarget,
        changeOrigin: true,
      },
    },
  },
})
