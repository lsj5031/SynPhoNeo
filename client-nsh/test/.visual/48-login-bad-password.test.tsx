// a wrong DSM password
import { test } from "nsh/test";
import { loginMock, openFixtureWindow, shotPair } from "./lib";

test("a wrong DSM password", async () => {
  const app = await openFixtureWindow();
  await loginMock(app);
  await app.waitFor("id:login-error", { timeout: 20_000 });
  await app.wait(500);
  await shotPair(app, "48-login-bad-password", undefined, 400);
}, 120_000);
