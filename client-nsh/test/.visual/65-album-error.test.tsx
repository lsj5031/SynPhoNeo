// 65. An album whose photos the NAS refuses.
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

test("an album that fails to load", async () => {
  const app = await openFixtureWindow();
  await enterMockLibrary(app);
  await openAlbums(app);
  await app.waitFor("id:album-grid >> label:Big Fur and Little Fur", { timeout: 20_000 });
  await app.press("id:album-grid >> label:Big Fur and Little Fur");
  await app.waitFor("id:album-photos-error", { timeout: 20_000 });
  await app.wait(600);
  await shotPair(app, "65-album-error", undefined, 450);
}, 120_000);
