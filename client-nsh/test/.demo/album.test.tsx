// Puts the window on the album list, where the second clip starts, and says where the
// cover it opens sits: the recorder drives the real pointer, so it needs a point.
//
//   nsh test test/.demo/album.test.tsx --attach=8794
//
// The points are in window points; the recorder adds the window's own corner.
import { test } from "nsh/test";
import { ALBUM, goAlbums, openLibrary } from "../.visual/lib";

function show(name: string, rect: { x: number; y: number; width: number; height: number } | null) {
  if (rect === null) {
    console.log(`[demo] rect ${name} none`);
    return;
  }
  console.log(
    `[demo] rect ${name} ${Math.round(rect.x)} ${Math.round(rect.y)} ${Math.round(rect.width)} ${Math.round(rect.height)}`,
  );
}

test("the album list the second clip starts from", async () => {
  const app = await openLibrary();
  await app.setViewport(1280, 760);
  // The first take ends in a lightbox or with a popover open; both are one Escape away.
  for (let attempt = 0; attempt < 3 && (app.shows("id:viewer-image") || app.shows("id:path-popover")); attempt++) {
    await app.keyboard.press("escape");
    await app.wait(500);
  }
  await goAlbums(app);
  await app.waitFor(`id:album-grid >> label:${ALBUM}`, { timeout: 90_000 });
  // Covers exist before their bytes do: a picture taken now would be empty boxes.
  await app.wait(2500);
  show("album-cover", app.layout(`id:album-grid >> label:${ALBUM}`));
  show("album-grid", app.layout("id:album-grid"));
  console.log(`[demo] album list ${app.shows("id:album-grid")}`);
  console.log("[demo] ready");
}, 240_000);
