// The month jump, landed: the box takes a month in any shape a person writes it.
import { test } from "nsh/test";
import { jumpTo, openAlbum, openLibrary, shot, waitForMonth } from "./lib";

test("the month jump, landed", async () => {
  const app = await openLibrary();
  await openAlbum(app);
  await jumpTo(app, "2026-10");
  await waitForMonth(app, "2026 年 10 月");
  await shot(app, "album-jump-landed.png");
}, 240_000);
