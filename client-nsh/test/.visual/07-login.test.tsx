// The sign-in screen, with the account picker open.
//
// This is the one flow that needs no NAS: it opens a fixture window with a demo
// address and two demo accounts, at the size every other picture has. It runs
// with `--target windows` on its own, not with `--attach`.
import { open, test } from "nsh/test";
import { SHOTS } from "./lib";

test("the sign-in screen, with the account picker", async () => {
  const app = await open("../../FixtureVisualLogin.tsx", { width: 962, height: 670 });
  await app.setViewport(962, 670);
  await app.waitFor("id:login-url", { timeout: 60_000 });
  await app.press("id:login-account-picker");
  await app.waitFor("id:login-accounts", { timeout: 15_000 });
  await app.wait(500);
  const path = `${SHOTS}/07-login.png`;
  await app.screenshot(path);
  console.log(`[visual] ${path}`);
}, 120_000);
