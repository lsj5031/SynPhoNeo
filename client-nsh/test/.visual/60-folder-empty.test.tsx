// 60. An empty folder chosen from the tree: its own empty notice.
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

test("an empty folder", async () => {
  const app = await openFixtureWindow();
  await enterMockLibrary(app);
  await openFolders(app);
  await app.waitFor("id:folder-empty-folders", { timeout: 20_000 });
  await app.press("id:folder-empty-folders");
  await app.waitFor("id:folder-node-104", { timeout: 20_000 });
  await app.press("id:folder-node-104");
  await app.waitFor("id:empty-hint", { timeout: 20_000 });
  await app.waitUntil(() => app.texts().some((text) => text.includes("这个文件夹是空的")), { timeout: 10_000 });
  await app.wait(500);
  await shotPair(app, "60-folder-empty", undefined, 450);
}, 120_000);
