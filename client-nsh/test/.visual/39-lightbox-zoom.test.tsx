// 39. The lightbox zoomed in: the reading shows the scale.
import { test } from "nsh/test";
import { albumAt, clearConditions, openLibrary, shotPair } from "./lib";
import type { App } from "./lib";

const PHOTO = "sample_20261024_184252.jpg";

/** Double click goes to 2×; the keys are the fallback if the click pair is too slow. */
async function zoomIn(app: App) {
  if (!app.shows("id:zoom-level")) {
    await app.press("id:viewer-surface");
    await app.press("id:viewer-surface");
    await app.wait(200);
  }
  if (!app.shows("id:zoom-level")) {
    await app.keyboard.press("plus");
    await app.wait(200);
    await app.keyboard.press("plus");
  }
  await app.waitFor("id:zoom-level", { timeout: 10_000 });
  await app.wait(500);
}

test("a zoomed photo shows its scale", async () => {
  const app = await openLibrary();
  await clearConditions(app);
  await albumAt(app, "2026-10");
  await app.press(`label:${PHOTO}`);
  await app.waitFor("id:viewer-image", { timeout: 60_000 });
  await app.waitUntil(() => app.texts().some((text) => text.includes("24 / 60")), { timeout: 30_000 });
  await zoomIn(app);
  await shotPair(app, "39-lightbox-zoom", () => zoomIn(app), 500);
}, 300_000);
