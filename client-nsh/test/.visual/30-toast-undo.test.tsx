// 30. The undo toast after 清空: one line at the bottom with 撤销 for five seconds.
// It is taken at each width from a fresh clear, because the toast lasts 5 s.
import { test } from "nsh/test";
import { clearConditions, NARROW, NORMAL, openLibrary, SHOTS, timelineAt, TIMELINE_MONTH } from "./lib";
import type { App } from "./lib";

async function chooseVideo(app: App) {
  await app.press("id:filter-open");
  await app.waitFor("id:filter-menu", { timeout: 15_000 });
  await app.press("id:filter-menu-type");
  await app.waitFor("id:type-option-0", { timeout: 15_000 });
  await app.press("id:type-option-0");
  await app.wait(1800);
  if (app.shows("id:type-panel")) {
    await app.keyboard.press("escape");
    await app.wait(400);
  }
}

test("the undo toast after clearing the filter", async () => {
  const app = await openLibrary();
  await clearConditions(app);
  await timelineAt(app, TIMELINE_MONTH);

  // At the default width: a fresh filter, then 清空.
  await app.setViewport(NORMAL.width, NORMAL.height);
  await app.wait(400);
  await chooseVideo(app);
  await app.press("id:filter-clear");
  await app.wait(350);
  await app.screenshot(`${SHOTS}/30-toast-undo.png`);
  console.log(`[visual] ${SHOTS}/30-toast-undo.png`);
  await app.wait(5600);

  // At the minimum width: the same, sized first so the toast is never resized.
  await app.setViewport(NARROW.width, NARROW.height);
  await app.wait(500);
  await chooseVideo(app);
  await app.press("id:filter-clear");
  await app.wait(350);
  await app.screenshot(`${SHOTS}/30-toast-undo-narrow.png`);
  console.log(`[visual] ${SHOTS}/30-toast-undo-narrow.png`);
  await app.wait(5600);
  await app.setViewport(NORMAL.width, NORMAL.height);
  await app.wait(400);
}, 300_000);
