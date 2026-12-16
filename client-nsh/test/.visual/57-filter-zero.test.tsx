// 57. A filter with no photos: the empty notice and its one action.
import { test } from "nsh/test";
import { enterMockLibrary, openFixtureWindow, shotPair } from "./lib";

test("a filter with no results", async () => {
  const app = await openFixtureWindow();
  await enterMockLibrary(app);
  await app.press("id:filter-open");
  await app.waitFor("id:filter-menu", { timeout: 15_000 });
  await app.press("id:filter-menu-camera");
  await app.waitFor("id:camera-option-180", { timeout: 15_000 });
  await app.press("id:camera-option-180");
  await app.press("id:filter-open");
  await app.waitFor("id:filter-menu", { timeout: 15_000 });
  await app.press("id:filter-menu-type");
  await app.waitFor("id:type-option-1", { timeout: 15_000 });
  await app.press("id:type-option-1");
  await app.waitFor("id:empty-hint", { timeout: 20_000 });
  await app.waitUntil(() => app.texts().some((text) => text.includes("没有符合条件的照片")), { timeout: 10_000 });
  await app.wait(600);
  await shotPair(app, "57-filter-zero", undefined, 450);
}, 120_000);
