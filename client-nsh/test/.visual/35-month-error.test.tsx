// 35. A month box entry that is not a month: the hint says how to write one.
import { test } from "nsh/test";
import { clearConditions, openLibrary, shotPair, timelineAt, TIMELINE_MONTH } from "./lib";
import type { App } from "./lib";

async function badMonth(app: App) {
  await app.type("id:month-jump", "十一月");
  await app.submit("id:month-jump");
  await app.waitUntil(() => app.texts().some((text) => text.includes("写成")), { timeout: 10_000 });
  await app.wait(400);
}

test("the month box rejects a bad month", async () => {
  const app = await openLibrary();
  await clearConditions(app);
  await timelineAt(app, TIMELINE_MONTH);
  await badMonth(app);
  await shotPair(app, "35-month-error", async () => {
    if (!app.texts().some((text) => text.includes("写成"))) await badMonth(app);
  }, 250);
  await app.clear("id:month-jump");
  await app.keyboard.press("escape");
  await app.wait(300);
}, 300_000);
