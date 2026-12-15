// 71. An album's photos while the NAS is answering.
import { test } from "nsh/test";
import { enterMockLibrary, NARROW, NORMAL, openFixtureWindow, SHOTS } from "./lib";
import type { App } from "./lib";

async function openAlbums(app: App) {
  await app.press("id:path-open");
  await app.waitFor("id:path-popover", { timeout: 15_000 });
  await app.wait(800);
  await app.press("id:path-albums");
  await app.waitUntil(() => !app.shows("id:path-popover"), { timeout: 10_000 });
}

test("an album while loading", async () => {
  const app = await openFixtureWindow();
  await enterMockLibrary(app);
  await openAlbums(app);
  await app.waitFor("id:album-grid >> label:Big Fur and Little Fur", { timeout: 20_000 });
  await app.press("id:album-grid >> label:Big Fur and Little Fur");
  await app.waitUntil(() => app.texts().some((text) => text.includes("正在读…")), { timeout: 5_000 });
  await app.wait(150);
  await app.setViewport(NORMAL.width, NORMAL.height);
  await app.screenshot(`${SHOTS}/71-album-loading.png`);
  console.log(`[visual] ${SHOTS}/71-album-loading.png`);
  await app.setViewport(NARROW.width, NARROW.height);
  await app.wait(300);
  await app.screenshot(`${SHOTS}/71-album-loading-narrow.png`);
  console.log(`[visual] ${SHOTS}/71-album-loading-narrow.png`);
  await app.setViewport(NORMAL.width, NORMAL.height);
}, 120_000);
