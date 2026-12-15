// 37. The place list's search box while narrowing the albums and folders.
import { test } from "nsh/test";
import { clearConditions, escape, openLibrary, quietAtMonth, shotPair, TIMELINE_MONTH } from "./lib";
import type { App } from "./lib";

async function show(app: App) {
  await escape(app);
  if (!app.shows("id:path-popover")) {
    await app.press("id:path-open");
    await app.waitFor("id:path-popover", { timeout: 15_000 });
    await app.wait(800);
  }
  if (app.shows("id:path-search") && app.value("id:path-search") !== "2026") {
    await app.clear("id:path-search");
    await app.type("id:path-search", "2026");
  }
  await app.wait(500);
}

test("the path list search", async () => {
  const app = await openLibrary();
  await clearConditions(app);
  await quietAtMonth(app, TIMELINE_MONTH);
  await show(app);
  await shotPair(app, "37-path-search", () => show(app), 400);
  await escape(app);
  await app.wait(300);
}, 300_000);
