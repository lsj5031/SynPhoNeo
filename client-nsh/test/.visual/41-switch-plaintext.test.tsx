// 41. The switch-account form with an unconfirmed http:// host: the plaintext
// warning and the safe action first.
import { test } from "nsh/test";
import { enterMockLibrary, NARROW, NORMAL, openFixtureWindow, SHOTS } from "./lib";

test("the plaintext warning on the switch form", async () => {
  const app = await openFixtureWindow();
  await enterMockLibrary(app);
  await app.press("id:switch-account");
  await app.waitFor("id:switch-url", { timeout: 15_000 });
  await app.clear("id:switch-url");
  await app.type("id:switch-url", "http://127.0.0.1:5999");
  await app.waitFor("id:switch-plaintext-warning", { timeout: 10_000 });
  await app.wait(250);
  await app.setViewport(NORMAL.width, NORMAL.height);
  await app.wait(200);
  await app.screenshot(`${SHOTS}/41-switch-plaintext.png`);
  console.log(`[visual] ${SHOTS}/41-switch-plaintext.png`);
  await app.setViewport(NARROW.width, NARROW.height);
  await app.wait(400);
  await app.screenshot(`${SHOTS}/41-switch-plaintext-narrow.png`);
  console.log(`[visual] ${SHOTS}/41-switch-plaintext-narrow.png`);
}, 300_000);
