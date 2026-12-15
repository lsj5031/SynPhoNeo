// 53. The session ended and the silent re-login failed: the bar over the library.
import { test } from "nsh/test";
import { loginMock, openFixtureWindow, shotPair } from "./lib";

test("the re-login banner", async () => {
  const app = await openFixtureWindow();
  await loginMock(app);
  await app.waitFor("id:photo-grid", { timeout: 45_000 });
  await app.waitFor("id:tile-image", { timeout: 45_000 });
  await app.wait(600);
  if (!app.shows("id:relogin-banner")) {
    await app.press("id:toolbar-more");
    await app.waitFor("id:toolbar-more-menu", { timeout: 10_000 });
    await app.press("id:more-refresh");
  }
  await app.waitFor("id:relogin-banner", { timeout: 20_000 });
  await app.waitFor("id:tile-image", { timeout: 20_000 });
  await app.wait(2000);
  await shotPair(app, "53-relogin-banner", undefined, 600);
}, 120_000);
