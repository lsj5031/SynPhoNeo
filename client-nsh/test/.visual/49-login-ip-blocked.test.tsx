// an IP blocked by DSM
import { test } from "nsh/test";
import { loginMock, openFixtureWindow, shotPair } from "./lib";

test("an IP blocked by DSM", async () => {
  const app = await openFixtureWindow();
  await loginMock(app);
  await app.waitFor("id:login-error", { timeout: 20_000 });
  await app.wait(500);
  await shotPair(app, "49-login-ip-blocked", undefined, 400);
}, 120_000);
