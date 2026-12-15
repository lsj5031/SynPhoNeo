import { test } from "nsh/test";
// 29. The settings sheet: cache, page size, data directory, heartbeat log, account.
import { clearConditions, escape, openLibrary, quietAtMonth, shotPair, TIMELINE_MONTH } from "./lib";
import type { App } from "./lib";

async function show(app: App) {
  if (app.shows("id:settings-sheet")) {
    await app.press("id:settings-close");
    await app.wait(200);
  }
  await escape(app);
  await quietAtMonth(app, TIMELINE_MONTH);
  if (app.shows("id:settings-open")) {
    await app.press("id:settings-open");
  } else {
    await app.press("id:toolbar-more");
    await app.waitFor("id:toolbar-more-menu", { timeout: 15_000 });
    await app.press("id:more-settings");
  }
  await app.waitFor("id:settings-sheet", { timeout: 15_000 });
  await app.wait(900);
}

test("the settings sheet", async () => {
  const app = await openLibrary();
  await clearConditions(app);
  await show(app);
  await shotPair(app, "29-settings", () => show(app), 400);
  if (app.shows("id:settings-close")) {
    await app.press("id:settings-close");
    await app.wait(300);
  }
}, 300_000);
