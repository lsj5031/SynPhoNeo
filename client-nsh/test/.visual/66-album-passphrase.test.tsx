// 66. A shared album asks for its passphrase.
import { test } from "nsh/test";
import { enterMockLibrary, goAlbums, openFixtureWindow, shotPair } from "./lib";
import type { App } from "./lib";

test("the shared album's passphrase", async () => {
  const app = await openFixtureWindow();
  await enterMockLibrary(app);
  await goAlbums(app);
  await app.waitFor("id:album-grid >> label:2026 夏日", { timeout: 20_000 });
  await app.press("id:album-grid >> label:2026 夏日");
  await app.waitFor("id:album-passphrase", { timeout: 20_000 });
  await app.waitFor("id:album-passphrase-input", { timeout: 10_000 });
  await app.wait(500);
  await shotPair(app, "66-album-passphrase", async () => {
    if (!app.shows("id:album-passphrase")) {
      await goAlbums(app);
      await app.waitFor("id:album-grid >> label:2026 夏日", { timeout: 20_000 });
      await app.press("id:album-grid >> label:2026 夏日");
      await app.waitFor("id:album-passphrase", { timeout: 20_000 });
      await app.wait(400);
    }
  }, 400);
}, 120_000);
