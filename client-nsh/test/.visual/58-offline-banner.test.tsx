// 58. The NAS goes away after the first page: the offline line with 重连.
import { test } from "nsh/test";
import { enterMockLibrary, openFixtureWindow, shotPair } from "./lib";
import type { App } from "./lib";

async function refresh(app: App) {
  if (app.shows("id:offline-banner")) return;
  if (!app.shows("id:toolbar-more-menu")) {
    await app.press("id:toolbar-more");
    await app.waitFor("id:toolbar-more-menu", { timeout: 10_000 });
  }
  await app.press("id:more-refresh");
  await app.waitFor("id:offline-banner", { timeout: 20_000 });
  await app.wait(500);
}

test("the offline banner", async () => {
  const app = await openFixtureWindow();
  await enterMockLibrary(app);
  await refresh(app);
  await shotPair(app, "58-offline-banner", () => refresh(app), 400);
}, 120_000);
