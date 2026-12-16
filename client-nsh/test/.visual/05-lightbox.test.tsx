// 5. One photo, large: its name, its place in the album, the controls.
import { test } from "nsh/test";
import { albumAt, clearConditions, openLibrary, shotPair } from "./lib";

/** The cliffs, 24th of the album's 60: no people in it. */
const PHOTO = "sample_20261024_184252.jpg";

test("one photo in the lightbox", async () => {
  const app = await openLibrary();
  await clearConditions(app);
  await albumAt(app, "2026-10");
  await app.waitFor(`label:${PHOTO}`, { timeout: 60_000 });
  await app.press(`label:${PHOTO}`);
  await app.waitFor("id:viewer-image", { timeout: 60_000 });
  await app.waitUntil(() => app.texts().some((text) => text.includes("24 / 60")), { timeout: 30_000 });
  await shotPair(app, "05-lightbox", undefined, 500);
}, 300_000);
