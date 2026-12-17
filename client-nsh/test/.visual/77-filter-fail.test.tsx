// 77. A camera filter whose request fails: the previous grid and count stay on
// screen without a chip, and the offline strip offers 重试.
import { test } from "nsh/test";
import { enterMockLibrary, openFixtureWindow, shotPair } from "./lib";

test("a filter that fails keeps the previous grid", async () => {
  const app = await openFixtureWindow();
  await enterMockLibrary(app);
  await app.press("id:filter-open");
  await app.waitFor("id:filter-menu", { timeout: 15_000 });
  await app.press("id:filter-menu-camera");
  await app.waitFor("id:camera-option-180", { timeout: 15_000 });
  await app.press("id:camera-option-180");
  await app.waitFor("id:offline-banner", { timeout: 20_000 });
  await app.waitFor("id:retry", { timeout: 10_000 });
  await app.waitFor("label:IMG_00001.jpg", { timeout: 20_000 });
  await app.waitUntil(() => app.texts().some((text) => text.includes("/ 240 张")), { timeout: 10_000 });
  await app.wait(1000);
  await shotPair(app, "77-filter-fail", undefined, 700);
}, 150_000);
