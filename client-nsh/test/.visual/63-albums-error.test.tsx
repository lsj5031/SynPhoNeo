// 63. The album list when the NAS refuses it.
import { test } from "nsh/test";
import { enterMockLibrary, openFixtureWindow, shotPair } from "./lib";
import type { App } from "./lib";

async function openAlbums(app: App) {
  await app.press("id:path-open");
  await app.waitFor("id:path-popover", { timeout: 15_000 });
  await app.wait(800);
  await app.press("id:path-albums");
  await app.waitUntil(() => !app.shows("id:path-popover"), { timeout: 10_000 });
}

test("the album list error", async () => {
  const app = await openFixtureWindow();
  await enterMockLibrary(app);
  await openAlbums(app);
  await app.waitFor("id:album-error", { timeout: 20_000 });
  await app.wait(600);
  await shotPair(app, "63-albums-error", undefined, 450);
}, 120_000);
