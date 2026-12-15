// 44. The sign-in form with 「记住这台 NAS 的密码」 turned off.
import { test } from "nsh/test";
import { openFirstRun, shotPair } from "./lib";

test("remember password off", async () => {
  const app = await openFirstRun();
  await app.type("id:setup-url", "https://192.168.1.10:5001");
  await app.type("id:setup-account", "home");
  await app.press("id:setup-save");
  await app.waitFor("id:login-url", { timeout: 60_000 });
  await app.press("id:remember-password");
  await app.wait(400);
  await shotPair(app, "44-login-remember-off", undefined, 400);
}, 120_000);
