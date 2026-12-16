import { test } from "nsh/test";
// 26. The command palette, open on every command.
import { clearConditions, escape, openCommandPalette, openLibrary, quietAtMonth, shotPair, TIMELINE_MONTH } from "./lib";
import type { App } from "./lib";

async function show(app: App) {
  await escape(app);
  await quietAtMonth(app, TIMELINE_MONTH);
  await openCommandPalette(app);
  await app.wait(500);
}

test("the command palette", async () => {
  const app = await openLibrary();
  await clearConditions(app);
  await show(app);
  await shotPair(app, "26-command-palette", () => show(app), 400);
  await escape(app);
  await app.wait(300);
}, 300_000);
