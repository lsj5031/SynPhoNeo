// 47. Signing in while the NAS is slow: the button says what it is doing.
import { test } from "nsh/test";
import { loginMock, NARROW, NORMAL, openFixtureWindow, SHOTS } from "./lib";

test("the sign-in button while busy", async () => {
  const app = await openFixtureWindow();
  await loginMock(app);
  await app.waitUntil(() => app.texts().some((text) => text.includes("登录中…")), { timeout: 10_000 });
  await app.wait(300);
  await app.setViewport(NORMAL.width, NORMAL.height);
  await app.screenshot(`${SHOTS}/47-login-busy.png`);
  console.log(`[visual] ${SHOTS}/47-login-busy.png`);
  await app.setViewport(NARROW.width, NARROW.height);
  await app.wait(400);
  await app.screenshot(`${SHOTS}/47-login-busy-narrow.png`);
  console.log(`[visual] ${SHOTS}/47-login-busy-narrow.png`);
}, 120_000);
