/**
 * Probes: the login recipe (research §16 #2/#3) and the session lifecycle
 * (#4: duplicated-login 107 semantics, expired-sid 119).
 *
 * authRecipe runs FIRST (documents how the runner itself logged in);
 * sessionLifecycle runs LAST — it deliberately disturbs sessions.
 */

import type { ProbeContext, ProbeModule } from './types.js'
import { NasClient } from '../nasClient.js'
import { loadNasConfig } from '../config.js'

async function authRecipe(ctx: ProbeContext): Promise<string[]> {
  // The runner already logged in — record the observed facts, no new calls.
  const sid = ctx.client.currentSid()
  const lines = [
    'Login recipe re-confirmed in-kit (runner login):',
    '  POST /webapi/entry.cgi api=SYNO.API.Auth version=6 method=login format=sid',
    '  account + passwd + (device_id + device_name)  — OTP skipped via saved did',
    '  (fallback path: otp_code + enable_device_token=yes + device_name, TOTP windows +1/0/+2)',
    '  NO `session` parameter — named sessions 402 on this account (readiness-verified).',
    `  result: sid issued=${sid !== null} (value never recorded)`,
  ]
  if (sid !== null) ctx.secrets.push(sid)
  const did = ctx.client.currentDid()
  if (did) ctx.secrets.push(did)
  lines.push(`  device token available (did)=${did !== null} (value never recorded)`)
  return lines
}

/**
 * Session lifecycle: second concurrent login (107 semantics), then stale-sid
 * reuse (119). Runs at the very end — it invalidates the main session.
 */
async function sessionLifecycle(ctx: ProbeContext): Promise<string[]> {
  const lines: string[] = []
  const sid1 = ctx.client.currentSid() ?? ''

  // 1. Second login, same account, same device token → concurrent session.
  const cfg = loadNasConfig()
  const second = new NasClient(cfg)
  const t0 = Date.now()
  await second.login()
  const secondLoginMs = Date.now() - t0
  const sid2 = second.currentSid() ?? ''
  ctx.secrets.push(sid2)
  const did2 = second.currentDid()
  if (did2 && did2 !== ctx.client.currentDid()) ctx.secrets.push(did2)
  lines.push(`second concurrent login (device token): OK in ${secondLoginMs}ms — DSM allowed it (no auto-rejection observed)`)

  // 2. Use the FIRST sid after the duplicate login → 107 interrupted? or alive?
  const probeFirst = await ctx.client.callWithSid(sid1, 'SYNO.Foto.UserInfo', 1, 'me')
  lines.push(
    `first sid AFTER duplicate login: success=${probeFirst.json.success} code=${probeFirst.json.error?.code ?? '-'} ` +
      `(${probeFirst.elapsedMs}ms) — 107=interrupted-by-duplicate, success=both sessions coexist`,
  )

  // 3. Logout the second session properly, confirm its sid is dead.
  await second.logout()
  const probeSecond = await ctx.client.callWithSid(sid2, 'SYNO.Foto.UserInfo', 1, 'me')
  lines.push(`second sid after ITS logout: success=${probeSecond.json.success} code=${probeSecond.json.error?.code ?? '-'} (expect 119)`)

  // 4. Logout the first session, then reuse → 119.
  await ctx.client.logout()
  const stale = await ctx.client.callWithSid(sid1, 'SYNO.Foto.UserInfo', 1, 'me')
  lines.push(`first sid after ITS logout: success=${stale.json.success} code=${stale.json.error?.code ?? '-'} (expect 119 — the gateway's session-expiry trigger)`)
  ctx.fixture('error-119-stale-sid.json', stale.json)

  // 5. Garbage sid.
  const bogus = await ctx.client.callWithSid('0'.repeat(32), 'SYNO.Foto.UserInfo', 1, 'me')
  lines.push(`bogus 32×'0' sid: success=${bogus.json.success} code=${bogus.json.error?.code ?? '-'} (expect 119)`)
  return lines
}

export const authRecipeProbe: ProbeModule = { name: 'authRecipe', run: authRecipe }
export const sessionLifecycleProbe: ProbeModule = { name: 'sessionLifecycle', run: sessionLifecycle }
