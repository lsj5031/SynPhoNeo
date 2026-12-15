// 75. 清空缓存: the toast and its way back.
import { test } from "nsh/test";
import { enterMockLibrary, NARROW, NORMAL, openFixtureWindow, SHOTS } from "./lib";

test("the cache-clear toast", async () => {
  const app = await openFixtureWindow();
  await enterMockLibrary(app);
  if (app.shows("id:settings-open")) {
    await app.press("id:settings-open");
  } else {
    await app.press("id:toolbar-more");
    await app.waitFor("id:toolbar-more-menu", { timeout: 15_000 });
    await app.press("id:more-settings");
  }
  await app.waitFor("id:settings-sheet", { timeout: 15_000 });
  await app.press("id:setting-cache-clear");
  await app.waitUntil(() => app.texts().some((text) => text.includes("已清空缓存")), { timeout: 15_000 });
  await app.press("id:settings-close");
  await app.wait(250);
  await app.setViewport(NORMAL.width, NORMAL.height);
  await app.screenshot(`${SHOTS}/75-toast-cache.png`);
  console.log(`[visual] ${SHOTS}/75-toast-cache.png`);
  await app.setViewport(NARROW.width, NARROW.height);
  await app.wait(350);
  await app.screenshot(`${SHOTS}/75-toast-cache-narrow.png`);
  console.log(`[visual] ${SHOTS}/75-toast-cache-narrow.png`);
}, 120_000);
