// an account without Synology Photos permission
import { test } from "nsh/test";
import { loginMock, openFixtureWindow, shotPair } from "./lib";

test("an account without Synology Photos permission", async () => {
  const app = await openFixtureWindow();
  await loginMock(app);
  await app.waitFor("id:login-error", { timeout: 20_000 });
  await app.wait(500);
  await shotPair(app, "52-auth-no-photos", undefined, 400);
}, 120_000);
