import { test } from "nsh/test";
// 14. The month box while typing: the list says which months the text means and
// where Enter will land.
import { clearConditions, escape, openLibrary, quietAtMonth, shotPair, TIMELINE_MONTH } from "./lib";
import type { App } from "./lib";

async function show(app: App) {
  await escape(app);
  await quietAtMonth(app, TIMELINE_MONTH);
  await app.type("id:month-jump", "2026-1");
  await app.waitFor("id:month-list", { timeout: 15_000 });
  await app.wait(500);
}

test("the month list while typing", async () => {
  const app = await openLibrary();
  await clearConditions(app);
  await show(app);
  await shotPair(app, "14-month-list", () => show(app), 400);
  await escape(app);
  await app.wait(300);
}, 300_000);
