// 68. The camera panel when the facet list fails.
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

test("the facet panel error", async () => {
  const app = await openFixtureWindow();
  await enterMockLibrary(app);
  await showCamera(app);
  await app.waitFor("id:facet-error", { timeout: 20_000 });
  await app.wait(600);
  await shotPair(app, "68-facets-error", async () => {
    await showCamera(app);
    await app.waitFor("id:facet-error", { timeout: 20_000 });
    await app.wait(400);
  }, 350);
}, 120_000);
