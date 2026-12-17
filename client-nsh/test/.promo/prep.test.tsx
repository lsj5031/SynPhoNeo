// Puts the promo window on the fixture library and prints the points the recorder
// drives with the real pointer. The points are in window points at 1280 x 720.
//
//   nsh run --target windows --port 8794
//   nsh test test/.promo/prep.test.tsx --attach=8794
import { test } from "nsh/test";
import { clearConditions, enterMockLibrary, goAlbums, goTimeline, openFixtureWindow, waitTiles } from "../.visual/lib";

/** The fixture album the promo opens: 120 photos across two months. */
const PROMO_ALBUM = "Big Fur and Little Fur";

function show(name: string, rect: { x: number; y: number; width: number; height: number } | null) {
  if (rect === null) {
    console.log(`[promo] rect ${name} none`);
    return;
  }
  console.log(
    `[promo] rect ${name} ${Math.round(rect.x)} ${Math.round(rect.y)} ${Math.round(rect.width)} ${Math.round(rect.height)}`,
  );
}

test("the promo window starts on the fixture timeline", async () => {
  const app = await openFixtureWindow();
  await enterMockLibrary(app);
  await app.setColorScheme("light");
  await app.setViewport(1280, 720);
  await app.wait(500);
  await clearConditions(app);
  await goTimeline(app);
  await app.waitFor("id:photo-grid", { timeout: 60_000 });
  await waitTiles(app);
  // Move keyboard focus off the first tile: one neutral menu open/close.
  if (app.shows("id:filter-open")) {
    await app.press("id:filter-open");
    await app.wait(200);
    await app.press("id:filter-open");
    await app.wait(300);
  }
  await app.wait(1200);

  show("tile", app.layout("id:tile >> nth=0"));
  show("tile2", app.layout("id:tile >> nth=1"));
  show("grid", app.layout("id:photo-grid"));
  show("search", app.layout("id:search-open"));
  show("path", app.layout("id:path-open"));

  // The album list's cover, so the album take can click it.
  await goAlbums(app);
  await app.waitFor(`id:album-grid >> label:${PROMO_ALBUM}`, { timeout: 60_000 });
  await app.wait(2500);
  show("album-cover", app.layout(`id:album-grid >> label:${PROMO_ALBUM}`));
  show("album-grid", app.layout("id:album-grid"));

  await goTimeline(app);
  await app.waitFor("id:tile", { timeout: 60_000 });
  await app.wait(1200);
  console.log("[promo] ready");
}, 240_000);
