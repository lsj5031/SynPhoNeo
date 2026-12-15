// 13. A year picked on the rail: the range is the path's last item, the counts and
// the months narrow to that year.
import { test } from "nsh/test";
import { clearConditions, closeIfShown, openLibrary, shotPair, timelineAt, TIMELINE_MONTH } from "./lib";

test("a year on the rail narrows the timeline", async () => {
  const app = await openLibrary();
  await clearConditions(app);
  await timelineAt(app, TIMELINE_MONTH);
  await app.hover("id:timeline-axis");
  await app.press("id:axis-2026");
  await app.wait(2000);
  await shotPair(app, "13-year-range", undefined, 1200);
  await closeIfShown(app, "path-date-clear");
  await app.wait(500);
}, 300_000);
