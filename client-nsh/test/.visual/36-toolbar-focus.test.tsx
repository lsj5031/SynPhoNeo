// 36. The keyboard focus ring on a toolbar control (Tab from the month box).
import { test } from "nsh/test";
import { clearConditions, openLibrary, shotPair, timelineAt, TIMELINE_MONTH } from "./lib";
import type { App } from "./lib";

async function focusNext(app: App) {
  await app.keyboard.press("tab");
  await app.wait(300);
}

test("the keyboard focus ring in the toolbar", async () => {
  const app = await openLibrary();
  await clearConditions(app);
  await timelineAt(app, TIMELINE_MONTH);
  await focusNext(app);
  await shotPair(app, "36-toolbar-focus", () => focusNext(app), 250);
}, 300_000);
