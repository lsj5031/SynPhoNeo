// 1. The start: the month timeline, the app at rest.
import { test } from "nsh/test";
import { clearConditions, openLibrary, shotPair, timelineAt, TIMELINE_MONTH } from "./lib";
import type { App } from "./lib";

/** Leaves the month box: one neutral menu open/close takes the focus off it. */
async function rest(app: App) {
  await timelineAt(app, TIMELINE_MONTH);
  if (app.shows("id:filter-menu")) {
    await app.press("id:filter-open");
    await app.wait(200);
  }
  await app.press("id:filter-open");
  await app.waitFor("id:filter-menu", { timeout: 10_000 });
  await app.press("id:filter-open");
  await app.wait(300);
}

test("the timeline, one month", async () => {
  const app = await openLibrary();
  await clearConditions(app);
  await shotPair(app, "01-timeline", () => rest(app), 5200);
}, 300_000);
