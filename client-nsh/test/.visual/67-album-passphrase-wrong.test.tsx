// 67. The wrong passphrase is refused, in place.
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
test("the shared album's passphrase", async () => {
  const app = await openFixtureWindow();
  await enterMockLibrary(app);
  await openAlbums(app);
  await app.waitFor("id:album-grid >> label:2026 夏日", { timeout: 20_000 });
  await app.press("id:album-grid >> label:2026 夏日");
  await app.waitFor("id:album-passphrase", { timeout: 20_000 });
  await app.waitFor("id:album-passphrase-input", { timeout: 10_000 });
  await app.type("id:album-passphrase-input", "nope");
  await app.press("id:album-passphrase-open");
  await app.waitFor("id:album-passphrase-error", { timeout: 15_000 });
  await app.wait(500);
  await shotPair(app, "67-album-passphrase-wrong", undefined, 400);
}, 120_000);
