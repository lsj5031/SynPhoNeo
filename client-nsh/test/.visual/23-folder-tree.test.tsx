import { test } from "nsh/test";
// 23. The folder tree pushing the grid aside, one level at a time.
import { clearConditions, openLibrary, quietAtMonth, shotPair, TIMELINE_MONTH } from "./lib";
import type { App } from "./lib";

async function closeFolder(app: App) {
  if (!app.shows("id:folder-panel")) return;
  if (app.shows("id:folder-toggle")) {
    await app.press("id:folder-toggle");
  } else {
    await app.press("id:toolbar-more");
    await app.waitFor("id:toolbar-more-menu", { timeout: 15_000 });
    await app.press("id:more-folder");
  }
  await app.waitUntil(() => !app.shows("id:folder-panel"), { timeout: 10_000 });
  await app.wait(250);
}

async function show(app: App) {
  await closeFolder(app);
  await quietAtMonth(app, TIMELINE_MONTH);
  if (app.shows("id:folder-toggle")) {
    await app.press("id:folder-toggle");
  } else {
    await app.press("id:toolbar-more");
    await app.waitFor("id:toolbar-more-menu", { timeout: 15_000 });
    await app.press("id:more-folder");
  }
  await app.waitFor("id:folder-panel", { timeout: 15_000 });
  await app.wait(2200);
}

test("the folder tree", async () => {
  const app = await openLibrary();
  await clearConditions(app);
  await show(app);
  await shotPair(app, "23-folder-tree", () => show(app), 500);
  await closeFolder(app);
  await app.wait(150);
}, 300_000);
