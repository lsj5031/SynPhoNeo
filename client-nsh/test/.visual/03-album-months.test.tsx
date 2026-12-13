// 3. One album, grouped by month: the header stays under the toolbar, the next
// month starts below it.
import { test } from "nsh/test";
import { jumpTo, openAlbum, openLibrary, settleMonth, shot, waitForMonth } from "./lib";

test("an album, grouped by month", async () => {
  const app = await openLibrary();
  await openAlbum(app);
  await jumpTo(app, "2026-12");
  await waitForMonth(app, "2026 年 12 月");
  await settleMonth(app, "id:album-photos");
  await shot(app, "03-album-months.png");
}, 240_000);
