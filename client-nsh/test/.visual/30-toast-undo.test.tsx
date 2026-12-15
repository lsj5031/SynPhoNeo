// 30. The undo toast after clearing the one filter with its chip ×: one line at
// the bottom with 撤销 for five seconds. It is taken at each width from a fresh
// filter, because the toast lasts 5 s.
import { test } from "nsh/test";
import { clearConditions, NARROW, NORMAL, openLibrary, SHOTS, timelineAt, TIMELINE_MONTH, waitTiles } from "./lib";
import type { App } from "./lib";

async function choosePhoto(app: App) {
  await app.press("id:filter-open");
  await app.waitFor("id:filter-menu", { timeout: 15_000 });
  await app.press("id:filter-menu-type");
  await app.waitFor("id:type-option-0", { timeout: 15_000 });
  await app.press("id:type-option-0");
  await waitTiles(app);
}

test("the undo toast after clearing the filter", async () => {
  const app = await openLibrary();
  await clearConditions(app);
  await timelineAt(app, TIMELINE_MONTH);

  await app.setViewport(NORMAL.width, NORMAL.height);
  await app.wait(400);
  await choosePhoto(app);
  await app.press("id:chip-type");
  await waitTiles(app);
  await app.wait(250);
  await app.screenshot(`${SHOTS}/30-toast-undo.png`);
  console.log(`[visual] ${SHOTS}/30-toast-undo.png`);
  await app.wait(5600);

  await app.setViewport(NARROW.width, NARROW.height);
  await app.wait(500);
  await choosePhoto(app);
  await app.press("id:chip-type");
  await waitTiles(app);
  await app.wait(250);
  await app.screenshot(`${SHOTS}/30-toast-undo-narrow.png`);
  console.log(`[visual] ${SHOTS}/30-toast-undo-narrow.png`);
  await app.wait(5600);
  await app.setViewport(NORMAL.width, NORMAL.height);
  await app.wait(400);
}, 300_000);
