// 6. The details line under a photo: its name, which carries the capture time,
// and its size.
import { test } from "nsh/test";
import { albumAt, clearConditions, openInfo, openLibrary, shotPair } from "./lib";

const PHOTO = "sample_20261024_184252.jpg";

test("the details line under a photo", async () => {
  const app = await openLibrary();
  await clearConditions(app);
  await albumAt(app, "2026-10");
  await app.waitFor(`label:${PHOTO}`, { timeout: 60_000 });
  await app.press(`label:${PHOTO}`);
  await app.waitFor("id:viewer-image", { timeout: 60_000 });
  await openInfo(app);
  await shotPair(app, "06-details", undefined, 500);
}, 300_000);
