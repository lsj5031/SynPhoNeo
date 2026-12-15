// a disabled DSM account
import { test } from "nsh/test";
import { loginMock, openFixtureWindow, shotPair } from "./lib";

test("a disabled DSM account", async () => {
  const app = await openFixtureWindow();
  await loginMock(app);
  await app.waitFor("id:login-error", { timeout: 20_000 });
  await app.wait(500);
  await shotPair(app, "51-auth-disabled", undefined, 400);
}, 120_000);
