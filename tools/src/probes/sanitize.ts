/**
 * Output sanitization for recorded probe data (mission invariant #6).
 *
 * Every JSON value written to `.fixtures/probe-fixtures/` or printed goes through
 * `sanitizeJson`: the serialized text is scrubbed of every live secret value
 * (sid, did, password, TOTP secret) plus credential-shaped URL fragments.
 * Fixture files must be commit-safe.
 */

/** Replaces every occurrence of each secret with a placeholder. */
export function redactSecrets(text: string, secrets: string[]): string {
  let out = text
  for (const secret of secrets) {
    if (secret && secret.length >= 4) {
      out = out.split(secret).join('<redacted>')
    }
  }
  // Credential-shaped query params (defense in depth — e.g. a captured URL).
  out = out.replace(/([?&_](?:sid|did|device_id|SynoToken)=)[^&"'\s]+/gi, '$1<redacted>')
  return out
}

/**
 * Deep-sanitizes a JSON value: secrets removed, parsed back to a structure.
 * Falls back to the scrubbed STRING if the scrub broke the JSON (should not
 * happen — secrets never overlap structural characters).
 */
export function sanitizeJson(value: unknown, secrets: string[]): unknown {
  // JSON.stringify(undefined) returns undefined (not a string) — e.g. an
  // error envelope's missing `data` — and must not crash redactSecrets.
  const text = redactSecrets(JSON.stringify(value) ?? 'null', secrets)
  try {
    return JSON.parse(text) as unknown
  } catch {
    return text
  }
}
