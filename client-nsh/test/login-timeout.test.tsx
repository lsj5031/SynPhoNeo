// A NAS that accepts the connection and never answers: the login must end, say the
// server did not answer, and offer a retry that sends the login again.
import { expect, open, test } from "nsh/test";
import { dsmRoutes, loginRequests } from "./fixtures/dsm";

const VIEWPORT = { width: 1280, height: 860 };
const PASSWORD = "fixture-password";

function logins(app: Awaited<ReturnType<typeof open>>) {
  return loginRequests(app.requests()).filter((request) => (request.body ?? "").includes("method=login"));
}

test("a NAS that never answers ends the login with an error and a retry", async () => {
  // The stub holds the login answer past the fixture's deadline, the way a NAS
  // that stopped answering does.
  const control = { expire: false, loginDelayMs: 5_000 };
  const app = await open("../FixtureTimeout.tsx", {
    network: dsmRoutes({ auth: "no-otp", control }),
    ...VIEWPORT,
  });

  await app.waitFor("id:password-input", { timeout: 20_000 });
  await app.type("id:password-input", PASSWORD);
  await app.press("id:password-submit");

  // The wait ends in an error the user can read, not in "登录中…" for ever.
  await app.waitFor("id:login-error", { timeout: 20_000 });
  expect(app.texts().join(" ")).toContain("没有响应");
  expect(app.shows("id:login-retry")).toBe(true);
  expect(app.enabled("id:password-submit")).toBe(true);
  expect(app.texts()).not.toContain("登录中…");
  expect(logins(app).length).toBe(1);

  // The NAS answers again: the retry sends the login a second time and signs in.
  control.loginDelayMs = 0;
  await app.press("id:login-retry");
  await app.waitFor("id:tile", { timeout: 20_000 });
  expect(logins(app).length).toBe(2);
});
