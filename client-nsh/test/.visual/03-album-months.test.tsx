// 3. One album, grouped by month: the header stays under the toolbar, the next
// month starts below it.
import { test } from "nsh/test";
import { jumpTo, openAlbum, openLibrary, shot, waitForMonth } from "./lib";

test("an album, grouped by month", async () => {
  const app = await openLibrary();
  await openAlbum(app);
  await jumpTo(app, "2026-12");
  await waitForMonth(app, "2026 年 12 月");
  // The jump already leaves the header at the grid's top and its first row right under
  // the sticky bar; scrolling on would push that row under the bar.
  await shot(app, "03-album-months.png");
}, 240_000);
