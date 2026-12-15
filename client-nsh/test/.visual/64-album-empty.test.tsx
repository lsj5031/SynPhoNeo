// 64. An album with no photos.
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

test("an empty album", async () => {
  const app = await openFixtureWindow();
  await enterMockLibrary(app);
  await openAlbums(app);
  await app.waitFor("id:album-grid >> label:空相册", { timeout: 20_000 });
  await app.press("id:album-grid >> label:空相册");
  await app.waitFor("id:album-photos-empty", { timeout: 20_000 });
  await app.wait(600);
  await shotPair(app, "64-album-empty", undefined, 450);
}, 120_000);
