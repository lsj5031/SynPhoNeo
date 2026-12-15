// 70. The album list while the NAS is answering.
import { test } from "nsh/test";
import { loginMock, NARROW, NORMAL, openFixtureWindow, SHOTS } from "./lib";
import type { App } from "./lib";

async function openAlbums(app: App) {
  await app.press("id:path-open");
  await app.waitFor("id:path-popover", { timeout: 15_000 });
  await app.wait(800);
  await app.press("id:path-albums");
  await app.waitUntil(() => !app.shows("id:path-popover"), { timeout: 10_000 });
}

test("the album list while loading", async () => {
  const app = await openFixtureWindow();
  await loginMock(app);
  await app.waitFor("id:photo-grid", { timeout: 45_000 });
  await openAlbums(app);
  await app.waitFor("id:album-loading", { timeout: 10_000 });
  await app.wait(200);
  await app.screenshot(`${SHOTS}/70-albums-loading.png`);
  console.log(`[visual] ${SHOTS}/70-albums-loading.png`);
  await app.setViewport(NARROW.width, NARROW.height);
  await app.wait(300);
  await app.screenshot(`${SHOTS}/70-albums-loading-narrow.png`);
  console.log(`[visual] ${SHOTS}/70-albums-loading-narrow.png`);
  await app.setViewport(NORMAL.width, NORMAL.height);
}, 120_000);
