// 11. A sign-in against an address with nothing behind it: the reason sits under
// the address field and the form stays usable. No NAS is contacted.
import { test } from "nsh/test";
import { openFirstRun, shotPair } from "./lib";

test("a sign-in to an unreachable address says why", async () => {
  const app = await openFirstRun();
  await app.type("id:setup-url", "https://127.0.0.1:5001");
  await app.type("id:setup-account", "home");
  await app.press("id:setup-save");
  await app.waitFor("id:login-url", { timeout: 60_000 });
  await app.type("id:password-input", "not-a-real-password");
  await app.press("id:password-submit");
  await app.waitFor("id:login-address-error", { timeout: 45_000 });
  await app.wait(400);
  await shotPair(app, "11-login-error", undefined, 400);
}, 180_000);
