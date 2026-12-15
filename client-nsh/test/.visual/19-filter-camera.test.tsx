import { test } from "nsh/test";
// 19. The camera panel under the toolbar, over the grid.
import { clearConditions, escape, openLibrary, quietAtMonth, shotPair, TIMELINE_MONTH } from "./lib";
import type { App } from "./lib";

async function show(app: App) {
  await escape(app);
  await quietAtMonth(app, TIMELINE_MONTH);
  await app.press("id:filter-open");
  await app.waitFor("id:filter-menu", { timeout: 15_000 });
  await app.press("id:filter-menu-camera");
  await app.waitFor("id:camera-panel", { timeout: 15_000 });
  await app.wait(1600);
}

test("the camera panel", async () => {
  const app = await openLibrary();
  await clearConditions(app);
  await show(app);
  await shotPair(app, "19-filter-camera", () => show(app), 500);
  await escape(app);
  await app.wait(400);
}, 300_000);
