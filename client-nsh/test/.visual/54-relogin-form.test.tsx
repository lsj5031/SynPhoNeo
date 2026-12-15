// 54. 重新登录 after a session expired: the switch form with its notice.
import { test } from "nsh/test";
import { loginMock, openFixtureWindow, shotPair } from "./lib";

test("the expired-session login form", async () => {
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
  await app.press("id:relogin-open");
  await app.waitFor("id:switch-url", { timeout: 15_000 });
  await app.wait(600);
  await shotPair(app, "54-relogin-form", undefined, 400);
}, 120_000);
