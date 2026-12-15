import { test } from "nsh/test";
// 18. The filter menu: one entry beside 筛选 opens the four lists.
import { clearConditions, escape, openLibrary, quietAtMonth, shotPair, TIMELINE_MONTH } from "./lib";
import type { App } from "./lib";

async function show(app: App) {
  if (app.shows("id:filter-menu")) {
    await app.press("id:filter-open");
    await app.wait(250);
  }
  await quietAtMonth(app, TIMELINE_MONTH);
  await app.press("id:filter-open");
  await app.waitFor("id:filter-menu", { timeout: 15_000 });
}

test("the filter menu", async () => {
  const app = await openLibrary();
  await clearConditions(app);
  await show(app);
  await shotPair(app, "18-filter-menu", () => show(app), 400);
  if (app.shows("id:filter-menu")) {
    await app.press("id:filter-open");
    await app.wait(300);
  }
}, 300_000);
