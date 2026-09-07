import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/**
 * Loads the repo-root `.env.nas` into process.env for integration tests
 * against the real NAS. Values are NEVER logged or printed. Entries already
 * present in process.env win.
 */
const envFile = fileURLToPath(new URL('../../../.env.nas', import.meta.url))

try {
  const raw = readFileSync(envFile, 'utf8')
  for (const line of raw.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const eq = trimmed.indexOf('=')
    if (eq <= 0) continue
    const key = trimmed.slice(0, eq).trim()
    let value = trimmed.slice(eq + 1).trim()
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1)
    }
    if (!(key in process.env)) process.env[key] = value
  }
} catch {
  // .env.nas missing or unreadable — integration specs that need NAS config
  // fail explicitly on their own.
}
