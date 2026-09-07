import Fastify from 'fastify'
import type { GatewayConfig } from './config.js'

/**
 * Fastify app factory (architecture.md §2) — never listens itself.
 * Tests drive the returned instance with fastify.inject; src/main.ts is the
 * listening entry. Route groups land here in M0/M1 features.
 */
export function buildApp(config: GatewayConfig) {
  const app = Fastify({
    logger: { level: config.logLevel },
  })

  // Health probe for services.yaml — no auth.
  app.get('/health', async () => ({ ok: true }))

  return app
}
