// Puts the promo window on the fixture album list and prints where the album cover is.
//
//   nsh test test/.promo/album-list.test.tsx --attach=8794
import { test, open } from "nsh/test";
import { dismiss, goAlbums } from "../.visual/lib";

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

test("the promo window is on the album list", async () => {
  const app = await open("../../App.tsx");
  await app.setColorScheme("light");
  await app.setViewport(1280, 720);
  await app.wait(400);
  await dismiss(app);
  await goAlbums(app);
  await app.waitFor(`id:album-grid >> label:${PROMO_ALBUM}`, { timeout: 60_000 });
  await app.wait(2500);
  show("album-cover", app.layout(`id:album-grid >> label:${PROMO_ALBUM}`));
  console.log("[promo] album-list");
}, 180_000);
