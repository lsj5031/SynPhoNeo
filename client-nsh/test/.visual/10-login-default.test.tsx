// 10. The sign-in form at rest: a secure address, no warning, the picker closed.
import { test } from "nsh/test";
import { openFirstRun, shotPair } from "./lib";

test("the sign-in form at rest", async () => {
  const app = await openFirstRun();
  await app.type("id:setup-url", "https://192.168.1.10:5001");
  await app.type("id:setup-account", "home");
  await app.press("id:setup-save");
  await app.waitFor("id:login-url", { timeout: 60_000 });
  await app.wait(500);
  await shotPair(app, "10-login-default", undefined, 500);
}, 120_000);
