// 12. A plain http:// address: the form says the password would cross in the clear
// and offers https first. Nothing is sent until the host is confirmed.
import { test } from "nsh/test";
import { openFirstRun, shotPair } from "./lib";

test("the plaintext warning on an http:// address", async () => {
  const app = await openFirstRun();
  await app.type("id:setup-url", "192.168.1.10:5000");
  await app.type("id:setup-account", "home");
  await app.press("id:setup-save");
  await app.waitFor("id:login-url", { timeout: 60_000 });
  await app.waitFor("id:plaintext-warning", { timeout: 15_000 });
  await app.wait(500);
  await shotPair(app, "12-login-plaintext", undefined, 500);
}, 120_000);
