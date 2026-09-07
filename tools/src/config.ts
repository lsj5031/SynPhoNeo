import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/**
 * Tools config pattern (scaffold-monorepo): configuration comes from
 * process.env; this package additionally loads the repo-root `.env.nas` file
 * (NAS_URL, NAS_ACCOUNT, NAS_PASSWORD, NAS_TOTP_SECRET, NAS_TLS_INSECURE).
 * All values are secrets — NEVER log, print, or echo them; use redact() when
 * a value must appear in output.
 */

export interface NasToolConfig {
  nasUrl: string
  account: string
  password: string
  totpSecret: string
  tlsInsecure: boolean
}

/** Masks a secret for safe display in logs/reports. */
export function redact(_value: string): string {
  return '***'
}

/** Parses `.env`-style content: KEY=VALUE lines, `#` comments, optional quotes. */
export function parseEnvFile(raw: string): Record<string, string> {
  const out: Record<string, string> = {}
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
    if (key) out[key] = value
  }
  return out
}

function defaultEnvFile(): string {
  // tools/src/config.ts → repo root .env.nas
  return fileURLToPath(new URL('../../.env.nas', import.meta.url))
}

/**
 * Merges the .env.nas file into `env` (existing entries win) and returns the
 * typed NAS config. Throws when a required key is missing — the error names
 * the key only, never its value.
 */
export function loadNasConfig(
  options: { envFile?: string; env?: Record<string, string | undefined> } = {},
): NasToolConfig {
  const env = options.env ?? process.env
  const envFile = options.envFile ?? defaultEnvFile()

  const parsed = parseEnvFile(readFileSync(envFile, 'utf8'))
  for (const [key, value] of Object.entries(parsed)) {
    if (!(key in env)) env[key] = value
  }

  const required = ['NAS_URL', 'NAS_ACCOUNT', 'NAS_PASSWORD', 'NAS_TOTP_SECRET'] as const
  for (const key of required) {
    if (!env[key]) throw new Error(`Missing required NAS config key: ${key}`)
  }

  const tlsInsecure = env.NAS_TLS_INSECURE
  return {
    nasUrl: env.NAS_URL!,
    account: env.NAS_ACCOUNT!,
    password: env.NAS_PASSWORD!,
    totpSecret: env.NAS_TOTP_SECRET!,
    tlsInsecure: tlsInsecure === 'true' || tlsInsecure === '1',
  }
}
