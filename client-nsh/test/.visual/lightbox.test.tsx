// One photo in the lightbox: its name, its place in the album, the controls.
import { test } from "nsh/test";
import { jumpTo, openAlbum, openLibrary, shot, waitForMonth } from "./lib";

/** The cliffs, 24th of the album's 60: no people in it. */
const PHOTO = "sample_20261024_184252.jpg";

test("one photo in the lightbox", async () => {
  const app = await openLibrary();
  await openAlbum(app);
  await jumpTo(app, "2026-10");
  await waitForMonth(app, "2026 年 10 月");
  await app.press(`label:${PHOTO}`);
  await app.waitFor("id:viewer-image", { timeout: 60_000 });
  await app.waitUntil(() => app.texts().some((text) => text.includes("24 / 60")), { timeout: 30_000 });
  await shot(app, "album-lightbox.png");
}, 240_000);
