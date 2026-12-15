// 73. The full picture failed: the notice with 打开原图.
import { test } from "nsh/test";
import { loginMock, openFixtureWindow, shotPair } from "./lib";

test("the lightbox when the picture fails", async () => {
  const app = await openFixtureWindow();
  await loginMock(app);
  await app.waitFor("label:IMG_00001.jpg", { timeout: 45_000 });
  await app.press("label:IMG_00001.jpg");
  await app.waitFor("id:viewer-error", { timeout: 25_000 });
  await app.waitUntil(() => app.texts().some((text) => text.includes("取不到这张图")), { timeout: 10_000 });
  await app.wait(500);
  await shotPair(app, "73-lightbox-error", undefined, 450);
}, 120_000);
