// 1. The start: the month timeline, the app at rest.
import { test } from "nsh/test";
import { goTimeline, openLibrary, jumpTo, settleMonth, shot, TIMELINE_MONTH, waitForMonth } from "./lib";

test("the timeline, one month", async () => {
  const app = await openLibrary();
  await goTimeline(app);
  await app.waitFor("id:photo-grid", { timeout: 60_000 });
  await jumpTo(app, TIMELINE_MONTH);
  await waitForMonth(app, "2026 年 9 月");
  await settleMonth(app, "id:photo-grid");
  await shot(app, "01-timeline.png");
}, 240_000);
