// 31. 切换账号 leaves the library for the editable address form, with the undo
// toast over it. 撤销 is pressed inside its five seconds: the session is kept and
// the library returns.
import { test } from "nsh/test";
import { clearConditions, NARROW, NORMAL, openLibrary, quietAtMonth, SHOTS, TIMELINE_MONTH } from "./lib";

test("the switch-account form and its undo", async () => {
  const app = await openLibrary();
  await clearConditions(app);
  await quietAtMonth(app, TIMELINE_MONTH);
  await app.setViewport(NORMAL.width, NORMAL.height);
  await app.wait(400);
  await app.press("id:switch-account");
  await app.waitFor("id:switch-url", { timeout: 15_000 });
  await app.wait(250);
  await app.screenshot(`${SHOTS}/31-switch-account.png`);
  console.log(`[visual] ${SHOTS}/31-switch-account.png`);
  await app.setViewport(NARROW.width, NARROW.height);
  await app.wait(300);
  await app.screenshot(`${SHOTS}/31-switch-account-narrow.png`);
  console.log(`[visual] ${SHOTS}/31-switch-account-narrow.png`);
  await app.press("id:toast-undo");
  await app.waitFor("id:photo-grid", { timeout: 30_000 });
  await app.setViewport(NORMAL.width, NORMAL.height);
  await app.wait(600);
}, 300_000);
