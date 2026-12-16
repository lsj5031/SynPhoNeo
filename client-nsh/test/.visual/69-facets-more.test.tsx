// 69. A long camera list: the first groups and the 更多（+N） action.
import { test } from "nsh/test";
import { enterMockLibrary, openFixtureWindow, shotPair } from "./lib";
import type { App } from "./lib";

async function showCamera(app: App) {
  if (app.shows("id:camera-panel")) return;
  if (app.shows("id:filter-menu")) {
    await app.press("id:filter-menu-camera");
  } else {
    await app.press("id:filter-open");
    await app.waitFor("id:filter-menu", { timeout: 15_000 });
    await app.press("id:filter-menu-camera");
  }
  await app.waitFor("id:camera-panel", { timeout: 15_000 });
}

test("the facet panel with more options", async () => {
  const app = await openFixtureWindow();
  await enterMockLibrary(app);
  await showCamera(app);
  await app.waitFor("id:facet-more", { timeout: 20_000 });
  // Counts arrive one by one: wait until the options show their real numbers.
  await app.waitUntil(
    () => app.texts().some((text) => /· \d+$/.test(text) && !text.endsWith("· 0")),
    { timeout: 20_000 },
  );
  await app.wait(500);
  await shotPair(app, "69-facets-more", async () => {
    await showCamera(app);
    await app.waitFor("id:facet-more", { timeout: 20_000 });
    await app.wait(400);
  }, 350);
}, 120_000);
