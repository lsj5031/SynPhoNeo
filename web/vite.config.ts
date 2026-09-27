import { readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { promisify } from 'node:util'
import { brotliCompress, gzip } from 'node:zlib'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

/** Sidecars consumed by the gateway's preCompressed static serving. */
function precompressedAssets(): Plugin {
  const gzipAsync = promisify(gzip)
  const brotliAsync = promisify(brotliCompress)
  let outDir: string
  return {
    name: 'precompressed-assets',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir)
    },
    async writeBundle(output, bundle) {
      const directory = output.dir ?? (output.file ? dirname(output.file) : outDir)
      await Promise.all(Object.keys(bundle).filter((name) => /\.(js|css)$/.test(name)).map(async (name) => {
        const path = resolve(directory, name)
        const bytes = await readFile(path)
        await Promise.all([
          gzipAsync(bytes).then((compressed) => writeFile(`${path}.gz`, compressed)),
          brotliAsync(bytes).then((compressed) => writeFile(`${path}.br`, compressed)),
        ])
      }))
    },
  }
}

const port = Number(process.env.PORT)
// VAL-AUTH-009 recipe: point a dev web instance at a throwaway gateway on a
// spare port (3100–3199) without touching the main stack. Default = the
// services.yaml gateway on 3100.
const proxyTarget = process.env.VITE_PROXY_TARGET ?? 'http://localhost:3100'

export default defineConfig({
  plugins: [react(), precompressedAssets()],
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
