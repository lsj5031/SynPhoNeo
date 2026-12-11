// The details line under a photo: its name, which carries the capture time, and
// its size.
import { test } from "nsh/test";
import { jumpTo, openAlbum, openLibrary, shot, waitForMonth } from "./lib";

const PHOTO = "sample_20261024_184252.jpg";

test("the details line under a photo", async () => {
  const app = await openLibrary();
  await openAlbum(app);
  await jumpTo(app, "2026-10");
  await waitForMonth(app, "2026 年 10 月");
  await app.press(`label:${PHOTO}`);
  await app.waitFor("id:viewer-image", { timeout: 60_000 });
  await app.press("id:info-toggle");
  await app.waitFor("id:exif-line", { timeout: 30_000 });
  await shot(app, "photo-details.png");
}, 240_000);
