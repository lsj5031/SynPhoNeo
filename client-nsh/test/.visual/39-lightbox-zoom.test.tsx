// 39. The lightbox zoomed in: the reading shows the scale.
import { test } from "nsh/test";
import { albumAt, clearConditions, openLibrary, shotPair } from "./lib";

const PHOTO = "sample_20261024_184252.jpg";

test("a zoomed photo shows its scale", async () => {
  const app = await openLibrary();
  await clearConditions(app);
  await albumAt(app, "2026-10");
  await app.press(`label:${PHOTO}`);
  await app.waitFor("id:viewer-image", { timeout: 60_000 });
  await app.waitUntil(() => app.texts().some((text) => text.includes("24 / 60")), { timeout: 30_000 });
  await app.keyboard.press("plus");
  await app.keyboard.press("plus");
  await app.waitFor("id:zoom-level", { timeout: 10_000 });
  await app.wait(500);
  await shotPair(app, "39-lightbox-zoom", async () => {
    if (!app.shows("id:zoom-level")) {
      await app.keyboard.press("plus");
      await app.waitFor("id:zoom-level", { timeout: 5_000 });
    }
  }, 500);
}, 300_000);
