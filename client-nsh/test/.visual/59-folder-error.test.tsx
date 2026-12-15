// 59. The folder tree when the NAS refuses the list.
import { test } from "nsh/test";
import { enterMockLibrary, openFixtureWindow, shotPair } from "./lib";
import type { App } from "./lib";

async function openFolders(app: App) {
  if (app.shows("id:folder-panel")) return;
  if (app.shows("id:folder-toggle")) {
    await app.press("id:folder-toggle");
  } else {
    await app.press("id:toolbar-more");
    await app.waitFor("id:toolbar-more-menu", { timeout: 15_000 });
    await app.press("id:more-folder");
  }
  await app.waitFor("id:folder-panel", { timeout: 15_000 });
}

test("the folder tree error", async () => {
  const app = await openFixtureWindow();
  await enterMockLibrary(app);
  await openFolders(app);
  await app.waitFor("id:folder-error", { timeout: 20_000 });
  await app.wait(600);
  await shotPair(app, "59-folder-error", async () => {
    await openFolders(app);
    await app.waitFor("id:folder-error", { timeout: 20_000 });
    await app.wait(400);
  }, 350);
}, 120_000);
