import { loadConfig } from './config.js'
import { buildApp } from './server.js'

// Dev/production entry: reads process.env (services.yaml sources .env.nas).
const config = loadConfig()
const app = buildApp(config)

app.listen({ port: config.port, host: '0.0.0.0' }).catch((err) => {
  app.log.error(err)
  process.exit(1)
})
