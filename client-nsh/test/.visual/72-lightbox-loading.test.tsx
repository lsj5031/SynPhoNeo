// 72. The lightbox while the sharp full picture is on its way: the quick one is
// already up and the corner says the sharp one is loading.
import { test } from "nsh/test";
import { loginMock, NARROW, NORMAL, openFixtureWindow, SHOTS } from "./lib";

test("the lightbox while the picture loads", async () => {
  const app = await openFixtureWindow();
  await loginMock(app);
  await app.waitFor("label:IMG_00001.jpg", { timeout: 45_000 });
  await app.press("label:IMG_00001.jpg");
  await app.waitFor("id:viewer-sharpening", { timeout: 15_000 });
  await app.wait(200);
  await app.setViewport(NORMAL.width, NORMAL.height);
  await app.screenshot(`${SHOTS}/72-lightbox-loading.png`);
  console.log(`[visual] ${SHOTS}/72-lightbox-loading.png`);
  await app.setViewport(NARROW.width, NARROW.height);
  await app.wait(300);
  await app.screenshot(`${SHOTS}/72-lightbox-loading-narrow.png`);
  console.log(`[visual] ${SHOTS}/72-lightbox-loading-narrow.png`);
}, 120_000);
