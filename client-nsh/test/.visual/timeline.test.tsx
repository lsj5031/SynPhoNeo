// The timeline: one month's photos under its header, the year rail on the right.
import { test } from "nsh/test";
import { goTimeline } from "../fixtures/nav";
import { openLibrary, jumpTo, shot, TIMELINE_MONTH, waitForMonth } from "./lib";

test("the timeline, one month", async () => {
  const app = await openLibrary();
  await goTimeline(app);
  await app.waitFor("id:photo-grid", { timeout: 60_000 });
  await jumpTo(app, TIMELINE_MONTH);
  await waitForMonth(app, "2026 年 9 月");
  await shot(app, "timeline-months.png");
}, 240_000);
