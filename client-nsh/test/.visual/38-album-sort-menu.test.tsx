// 38. The sort menu inside an album (its own saved order).
import { test } from "nsh/test";
import { clearConditions, escape, openAlbum, openLibrary, shotPair, waitTiles } from "./lib";
import type { App } from "./lib";

async function show(app: App) {
  await escape(app);
  if (app.shows("id:sort-menu")) {
    await app.press("id:sort-backdrop");
    await app.wait(200);
  }
  if (!app.texts().some((text) => text.includes("相册 › Sample Library"))) {
    await openAlbum(app);
    await waitTiles(app);
  }
  await app.press("id:toolbar-more");
  await app.waitFor("id:toolbar-more-menu", { timeout: 15_000 });
  await app.press("id:more-sort");
  await app.waitFor("id:sort-menu", { timeout: 15_000 });
}

test("the sort menu in an album", async () => {
  const app = await openLibrary();
  await clearConditions(app);
  await openAlbum(app);
  await waitTiles(app);
  await show(app);
  await shotPair(app, "38-album-sort-menu", () => show(app), 400);
  if (app.shows("id:sort-menu")) {
    await app.press("id:sort-backdrop");
    await app.wait(300);
  }
}, 300_000);
