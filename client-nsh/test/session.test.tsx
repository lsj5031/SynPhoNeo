// Session paths: a saved session goes straight to the grid with no login call,
// and a 119 asks for the password instead of re-logging in silently.
import { expect, open, test } from "nsh/test";
import { dsmRoutes, loginRequests } from "./fixtures/dsm";
import { expectCount } from "./fixtures/counts";

const VIEWPORT = { width: 1280, height: 860 };

test("a saved session opens the grid without asking for a password", async () => {
  const app = await open("../FixtureResume.tsx", { clock: {},
    network: dsmRoutes({ auth: "no-otp" }),
    ...VIEWPORT,
  });

  await app.waitFor("label:IMG_00001.jpg", { timeout: 20_000 });
  expectCount(app, 20_000);
  // No password prompt, and no login request: the sid came from the store.
  expect(app.count("id:password-input")).toBe(0);
  expect(loginRequests(app.requests()).length).toBe(0);
  // It did probe the session with the lightest call there is.
  expect(app.requests().some((request) => (request.body ?? "").includes("SYNO.Foto.UserInfo"))).toBe(
    true,
  );
});

test("119 sends the user back to the password step and does not re-login by itself", async () => {
  const app = await open("../FixtureResume.tsx", { clock: {},
    network: dsmRoutes({ expire: true }),
    ...VIEWPORT,
  });

  await app.waitFor("id:password-input", { timeout: 20_000 });
  expect(app.texts()).toContain("登录已过期，请重新输入密码");
  // Exactly the resumed probe reached the NAS; the app did not try to log in again.
  expect(loginRequests(app.requests()).length).toBe(0);
});
