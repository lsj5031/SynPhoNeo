// 切换账户 on the six-digit step: the first screen comes back, and a login started
// from it still ends in the grid. What a person sees, not how the form is kept.
import { expect, open, test } from "nsh/test";
import { dsmRoutes, OTP_CODE } from "./fixtures/dsm";

const VIEWPORT = { width: 1280, height: 860 };
const PASSWORD = "fixture-password";

test("switching from the code step returns to the account screen, and a fresh login still succeeds", async () => {
  const app = await open("../FixtureApp.tsx", { clock: {}, network: dsmRoutes({ auth: "otp" }), ...VIEWPORT });

  await app.waitFor("id:password-input", { timeout: 20_000 });
  await app.type("id:password-input", PASSWORD);
  await app.press("id:password-submit");
  await app.waitFor("id:otp-input", { timeout: 10_000 });

  // A code half typed, then the switch: none of it may come back.
  await app.type("id:otp-input", "1234");
  await app.press("id:otp-back");

  // The first screen: the password field is back, the saved accounts are listed,
  // and the code step is gone.
  await app.waitFor("id:password-input", { timeout: 10_000 });
  expect(app.shows("id:otp-input")).toBe(false);
  expect(app.shows("id:login-accounts")).toBe(true);
  expect(app.value("id:login-account")).toBe("fixture");

  // A fresh login: the password, then a new challenge with an empty field, then the grid.
  await app.type("id:password-input", PASSWORD);
  await app.press("id:password-submit");
  await app.waitFor("id:otp-input", { timeout: 10_000 });
  expect(app.value("id:otp-input")).toBe("");
  await app.type("id:otp-input", OTP_CODE);
  await app.press("id:otp-submit");
  await app.waitFor("id:photo-grid", { timeout: 20_000 });
});
