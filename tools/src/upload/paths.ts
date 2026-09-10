/**
 * HARD path confinement for every NAS write (architecture §6, NAS discipline).
 *
 * The test account can only ever see `/home`, but the uploader enforces it
 * again locally: every remote path is computed (never user-supplied) and
 * passes through `assertTestHomePath` before any API call. Unit-tested with
 * adversarial inputs.
 */

/** The test account's File Station root — the ONLY allowed write prefix. */
export const TEST_HOME_ROOT = '/home'

/**
 * Photos always land in `/home/Photos/YYYY/MM` (architecture §6).
 *
 * D18 (PRD §13): the library root is `/home/Photos` — the directory THIS
 * DSM's Photos app indexes. (The original seed went to `/home/Photo`, which
 * the Photos app ignores; relocated 2026-09-08 via a FileStation.Rename root
 * swap — CopyMove is 400-broken for this non-admin account; see
 * tools/src/upload/relocate.ts.)
 */
export function photoDir(year: number, month: number): string {
  const mm = String(month).padStart(2, '0')
  return `/home/Photos/${year}/${mm}`
}

export function photoRemotePath(year: number, month: number, filename: string): string {
  if (filename.includes('/') || filename.includes('\\') || filename.includes('\0')) {
    throw new Error(`filename rejected by path confinement: ${JSON.stringify(filename.slice(0, 40))}`)
  }
  return `${photoDir(year, month)}/${filename}`
}

/**
 * Throws unless `remotePath` is a normalised path strictly inside the test
 * home. Returns the path unchanged on success.
 */
export function assertTestHomePath(remotePath: string): string {
  if (remotePath.length === 0) throw new Error('path confinement: empty path')
  if (remotePath.includes('\0')) throw new Error('path confinement: null byte')
  if (remotePath.includes('\\')) throw new Error('path confinement: backslash')
  if (!remotePath.startsWith(`${TEST_HOME_ROOT}/`)) {
    throw new Error(`path confinement: outside ${TEST_HOME_ROOT}: ${remotePath.slice(0, 60)}`)
  }
  const segments = remotePath.split('/')
  // segments[0] is '' (leading slash). Internal empty segments = double slash.
  for (const seg of segments.slice(1)) {
    if (seg === '') throw new Error(`path confinement: empty segment (double slash): ${remotePath.slice(0, 60)}`)
    if (seg === '.' || seg === '..') throw new Error(`path confinement: dot segment: ${remotePath.slice(0, 60)}`)
  }
  return remotePath
}
