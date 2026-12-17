// Puts the promo window back on the whole timeline, light, at the top, before a take.
//
//   nsh test test/.promo/reset.test.tsx --attach=8794
import { test, open } from "nsh/test";
import { clearConditions, dismiss, goTimeline, waitTiles } from "../.visual/lib";

test("the promo window is back on the timeline", async () => {
  const app = await open("../../App.tsx");
  console.log("[promo] reset: open");
  await app.setColorScheme("light");
  await app.setViewport(1280, 720);
  await app.wait(400);
  console.log("[promo] reset: scheme+viewport");
  await dismiss(app);
  console.log("[promo] reset: dismissed");
  await goTimeline(app);
  console.log("[promo] reset: timeline");
  await app.waitFor("id:photo-grid", { timeout: 60_000 });
  await clearConditions(app);
  console.log("[promo] reset: conditions");
  await waitTiles(app);
  // Move keyboard focus off the first tile: one neutral menu open/close.
  if (app.shows("id:filter-open")) {
    await app.press("id:filter-open");
    await app.wait(200);
    await app.press("id:filter-open");
    await app.wait(300);
  }
  await app.scroll("id:photo-grid", -4000);
  await app.wait(900);
  console.log("[promo] reset");
}, 180_000);
