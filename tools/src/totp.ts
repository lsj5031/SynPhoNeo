/**
 * TOTP / login helper CLI.
 *
 *   node dist/totp.js codes   — print the three candidate codes (+1 first)
 *   node dist/totp.js login   — device-token login (OTP-free once a trusted
 *                               device is saved); NEVER prints secrets
 */

import { loadNasConfig } from './config.js'
import { NasClient } from './nasClient.js'
import { windowCodes } from './totpCore.js'

async function main(): Promise<void> {
  const command = process.argv[2] ?? 'codes'
  const config = loadNasConfig()

  if (command === 'codes') {
    // Codes are printed for the operator on purpose (ephemeral, 30 s expiry);
    // no other secret is ever printed by this CLI.
    for (const { label, code, offset } of windowCodes(config.totpSecret)) {
      const note = offset === 1 ? '   <- try first (NAS clock ahead)' : ''
      console.log(`${label} ${code}${note}`)
    }
    return
  }

  if (command === 'login') {
    const client = new NasClient(config)
    const { usedDeviceToken } = await client.login()
    console.log(usedDeviceToken ? 'Login OK (device token, OTP skipped).' : 'Login OK (TOTP).')
    if (!usedDeviceToken) console.log('Trusted-device id saved for future OTP-free logins.')
    await client.logout()
    console.log('Logged out. Session closed cleanly.')
    return
  }

  throw new Error(`unknown command: ${command} (expected "codes" or "login")`)
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
