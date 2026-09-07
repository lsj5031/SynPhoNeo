import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const port = Number(process.env.PORT)

export default defineConfig({
  plugins: [react()],
  server: {
    port: Number.isInteger(port) && port > 0 ? port : 3101,
    proxy: {
      // Gateway dev server (services.yaml): /api/* → Fastify on 3100.
      '/api': {
        target: 'http://localhost:3100',
        changeOrigin: true,
      },
    },
  },
})
