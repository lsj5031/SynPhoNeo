/**
 * Logging rules (PRD §6.6): every NAS-bound request logs API, duration and
 * result — never sid, password, TOTP, did, or full URLs with params.
 *
 * The structured callers (dsm/client, routes) only ever log fixed, safe
 * fields; the pino redact list is defense in depth so a secret-shaped key can
 * never survive into a log line, and sanitizeMessage() scrubs free-form error
 * text.
 */

/** Minimal logger surface the gateway modules rely on (pino-compatible). */
export interface LoggerLike {
  info(obj: Record<string, unknown>, msg?: string): void
  warn(obj: Record<string, unknown>, msg?: string): void
  error(obj: Record<string, unknown>, msg?: string): void
}

const REDACT_PATHS = [
  'account',
  'password',
  'passwd',
  'otp',
  'otp_code',
  'totp',
  'secret',
  'sid',
  'did',
  'device_id',
  'token',
  'authorization',
  'req.headers.cookie',
  'req.headers.authorization',
  'res.headers["set-cookie"]',
]

export function redactOptions(): { paths: string[]; censor: string } {
  return { paths: [...REDACT_PATHS], censor: '[REDACTED]' }
}

/** Strips URL-shaped and credential-shaped substrings from free-form text. */
export function sanitizeMessage(message: string): string {
  return message
    .replace(/https?:\/\/\S+/g, '<nas>')
    .replace(/\b(sid|passwd|password|otp_code|device_id)=[^\s&]+/gi, '$1=<redacted>')
}
