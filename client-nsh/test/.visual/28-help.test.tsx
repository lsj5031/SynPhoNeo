import { test } from "nsh/test";
// 28. The shortcut sheet.
import { clearConditions, escape, openLibrary, quietAtMonth, shotPair, TIMELINE_MONTH } from "./lib";
import type { App } from "./lib";

async function show(app: App) {
  if (app.shows("id:help-sheet")) {
    await app.press("id:help-close");
    await app.wait(200);
  }
  await escape(app);
  await quietAtMonth(app, TIMELINE_MONTH);
  if (app.shows("id:help-open")) {
    await app.press("id:help-open");
  } else {
    await app.press("id:toolbar-more");
    await app.waitFor("id:toolbar-more-menu", { timeout: 15_000 });
    await app.press("id:more-help");
  }
  await app.waitFor("id:help-sheet", { timeout: 15_000 });
}

test("the shortcut sheet", async () => {
  const app = await openLibrary();
  await clearConditions(app);
  await show(app);
  await shotPair(app, "28-help", () => show(app), 400);
  if (app.shows("id:help-close")) {
    await app.press("id:help-close");
    await app.wait(300);
  }
}, 300_000);
