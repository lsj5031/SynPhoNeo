// 1. The start: the month timeline, the app at rest.
import { test } from "nsh/test";
import { clearConditions, openLibrary, shotPair, timelineAt, TIMELINE_MONTH } from "./lib";

test("the timeline, one month", async () => {
  const app = await openLibrary();
  await clearConditions(app);
  await shotPair(app, "01-timeline", () => timelineAt(app, TIMELINE_MONTH), 5200);
}, 300_000);
