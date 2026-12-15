// 46. A config file the app cannot parse: the start-up error page.
import { test } from "nsh/test";
import { openFixtureWindow, shotPair } from "./lib";

test("the start-up error page", async () => {
  const app = await openFixtureWindow();
  await app.waitUntil(() => app.texts().some((text) => text.includes("没能连上 NAS")), { timeout: 30_000 });
  await app.wait(500);
  await shotPair(app, "46-startup-error", undefined, 400);
}, 120_000);
