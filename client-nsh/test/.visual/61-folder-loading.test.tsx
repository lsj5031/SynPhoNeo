// 61. The folder tree while its first level is on the wire.
import { test } from "nsh/test";
import { enterMockLibrary, NARROW, NORMAL, openFixtureWindow, SHOTS } from "./lib";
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

test("the folder tree while loading", async () => {
  const app = await openFixtureWindow();
  await enterMockLibrary(app);
  await openFolders(app);
  await app.waitFor("id:folder-loading", { timeout: 15_000 });
  await app.wait(250);
  await app.screenshot(`${SHOTS}/61-folder-loading.png`);
  console.log(`[visual] ${SHOTS}/61-folder-loading.png`);
  await app.setViewport(NARROW.width, NARROW.height);
  await app.wait(400);
  await app.screenshot(`${SHOTS}/61-folder-loading-narrow.png`);
  console.log(`[visual] ${SHOTS}/61-folder-loading-narrow.png`);
  await app.setViewport(NORMAL.width, NORMAL.height);
}, 120_000);
