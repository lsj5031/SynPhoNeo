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
}

main().catch((err: unknown) => {
  app.log.error(
    { msg: err instanceof Error ? sanitizeMessage(err.message) : 'startup failed' },
    'startup.failed',
  )
  process.exit(1)
})
