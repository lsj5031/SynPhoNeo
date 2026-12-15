import { test } from "nsh/test";
// 27. The command palette with a query that matches nothing.
import { clearConditions, escape, openLibrary, quietAtMonth, shotPair, TIMELINE_MONTH } from "./lib";
import type { App } from "./lib";

async function show(app: App) {
  await escape(app);
  await quietAtMonth(app, TIMELINE_MONTH);
  await app.keyboard.press("mod+k");
  await app.waitFor("id:command-palette", { timeout: 15_000 });
  await app.type("id:command-input", "zzzz");
  await app.waitFor("id:command-empty", { timeout: 15_000 });
}

test("the command palette with no match", async () => {
  const app = await openLibrary();
  await clearConditions(app);
  await show(app);
  await shotPair(app, "27-command-empty", () => show(app), 400);
  await escape(app);
  await app.wait(300);
}, 300_000);
