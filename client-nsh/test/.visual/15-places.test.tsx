import { test } from "nsh/test";
// 15. The place list under the path: the library, the albums and the folder tree.
import { clearConditions, escape, openLibrary, openPlaces, quietAtMonth, shotPair, TIMELINE_MONTH } from "./lib";
import type { App } from "./lib";

async function show(app: App) {
  await escape(app);
  await quietAtMonth(app, TIMELINE_MONTH);
  await openPlaces(app);
  await app.wait(1200);
}

test("the place list under the path", async () => {
  const app = await openLibrary();
  await clearConditions(app);
  await show(app);
  await shotPair(app, "15-places", () => show(app), 500);
  await escape(app);
  await app.wait(300);
}, 300_000);
