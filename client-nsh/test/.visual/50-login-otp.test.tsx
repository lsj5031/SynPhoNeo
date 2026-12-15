// 50. DSM asks for the six-digit authenticator code.
import { test } from "nsh/test";
import { loginMock, openFixtureWindow, shotPair } from "./lib";

test("the OTP step", async () => {
  const app = await openFixtureWindow();
  await loginMock(app);
  await app.waitFor("id:otp-input", { timeout: 20_000 });
  await app.wait(500);
  await shotPair(app, "50-login-otp", undefined, 400);
}, 120_000);
