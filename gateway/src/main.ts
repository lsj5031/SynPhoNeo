import { loadConfig } from './config.js'
import { sanitizeMessage } from './log.js'
import { buildApp } from './server.js'

// Dev/production entry: reads process.env (services.yaml sources .env.nas).
const config = loadConfig()
const app = buildApp(config)

async function main(): Promise<void> {
  // Cache SYNO.API.Info once at startup and log the version map (PRD §8.2).
  await app.dsm.initApiInfo()
  await app.listen({ port: config.port, host: '0.0.0.0' })
  // Effective-limits line (VAL-DEL-004 tunable observability): the same
  // request's log output visibly differs across LOG_LEVEL, and the
  // concurrency bounds are greppable without triggering NAS traffic.
  app.log.info(
    {
      event: 'gateway.start',
      port: config.port,
      thumbConcurrency: config.thumbConcurrency,
      listConcurrency: config.listConcurrency,
      facetTtl: config.facetTtl,
      logLevel: config.logLevel,
      webDist: process.env.WEB_DIST_DIR ?? null,
    },
    'gateway.start',
  )
}

main().catch((err: unknown) => {
  app.log.error(
    { msg: err instanceof Error ? sanitizeMessage(err.message) : 'startup failed' },
    'startup.failed',
  )
  process.exit(1)
})
