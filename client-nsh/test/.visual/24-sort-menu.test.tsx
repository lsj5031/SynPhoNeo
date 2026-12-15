import { test } from "nsh/test";
// 24. The sort menu under the toolbar's ··· menu.
import { clearConditions, escape, openLibrary, quietAtMonth, shotPair, TIMELINE_MONTH } from "./lib";
import type { App } from "./lib";

async function show(app: App) {
  await escape(app);
  await quietAtMonth(app, TIMELINE_MONTH);
  await app.press("id:toolbar-more");
  await app.waitFor("id:toolbar-more-menu", { timeout: 15_000 });
  await app.press("id:more-sort");
  await app.waitFor("id:sort-menu", { timeout: 15_000 });
}

test("the sort menu", async () => {
  const app = await openLibrary();
  await clearConditions(app);
  await show(app);
  await shotPair(app, "24-sort-menu", () => show(app), 400);
  if (app.shows("id:sort-menu")) {
    await app.press("id:sort-backdrop");
    await app.wait(300);
  }
}, 300_000);
