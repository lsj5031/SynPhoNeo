// 62. The album list when the NAS has no albums.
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

test("an empty album list", async () => {
  const app = await openFixtureWindow();
  await enterMockLibrary(app);
  await openAlbums(app);
  await app.waitFor("id:album-empty", { timeout: 20_000 });
  await app.wait(600);
  await shotPair(app, "62-albums-empty", undefined, 450);
}, 120_000);
