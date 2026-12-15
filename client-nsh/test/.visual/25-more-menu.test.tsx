import { test } from "nsh/test";
// 25. The ··· menu at both widths: sort, refresh, the command palette; the compact
// row's other tools join them at the minimum width.
import { clearConditions, escape, openLibrary, quietAtMonth, shotPair, TIMELINE_MONTH } from "./lib";
import type { App } from "./lib";

async function show(app: App) {
  if (app.shows("id:toolbar-more-menu")) {
    await app.press("id:toolbar-more");
    await app.wait(250);
  }
  await quietAtMonth(app, TIMELINE_MONTH);
  await app.press("id:toolbar-more");
  await app.waitFor("id:toolbar-more-menu", { timeout: 15_000 });
}

test("the more menu at both widths", async () => {
  const app = await openLibrary();
  await clearConditions(app);
  await show(app);
  await shotPair(app, "25-more-menu", () => show(app), 400);
  if (app.shows("id:toolbar-more-menu")) {
    await app.press("id:toolbar-more");
    await app.wait(300);
  }
}, 300_000);
