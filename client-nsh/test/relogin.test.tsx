// A swept session while the app is open: the keep-alive probe gets 119, the stored
// password renews the session with no window, and only a password that no longer
// works puts up the bar. The fixture compresses a keep-alive minute into a
// millisecond (its ladder is still the app's 5/10/20/40), so five minutes of waiting
// costs five seconds of test clock.
import { expect, open, test } from "nsh/test";
import { dsmRoutes, loginRequests } from "./fixtures/dsm";

const VIEWPORT = { width: 1280, height: 860 };
const PASSWORD = "fixture-password";
const FIRST_PROBE_MS = 5_000;
/** Two more keep-alive minutes: the probe after a failure would have been due. */
const TWO_MINUTES = 2_000;

/** The sign-in requests only: a logout or a heartbeat is not one. */
function logins(app: Awaited<ReturnType<typeof open>>) {
  return loginRequests(app.requests()).filter((request) => (request.body ?? "").includes("method=login"));
}

async function signIn(app: Awaited<ReturnType<typeof open>>) {
  await app.waitFor("id:password-input", { timeout: 20_000 });
  await app.type("id:password-input", PASSWORD);
  await app.press("id:password-submit");
  await app.waitFor("id:tile", { timeout: 20_000 });
  // The password is in the store before the session is swept.
  await app.waitFor("text:store:yes", { timeout: 10_000 });
}

test("a swept session is renewed silently, once, and the grid never leaves", async () => {
  const control = { expire: false };
  const app = await open("../FixtureKeepAlive.tsx", {
    network: dsmRoutes({ auth: "no-otp", acceptPassword: PASSWORD, control }),
    ...VIEWPORT,
  });

  await signIn(app);
  expect(logins(app).length).toBe(1);

  control.expire = true;
  await app.wait(FIRST_PROBE_MS + 5_000);

  // One more sign-in, with the stored password: no form, no bar.
  await app.waitUntil(() => logins(app).length === 2, { timeout: 20_000 });
  expect(app.shows("id:password-input")).toBe(false);
  expect(app.shows("id:relogin-banner")).toBe(false);
  await app.waitFor("text:session:sid", { timeout: 10_000 });
  expect(app.shows("id:tile")).toBe(true);
});

test("a password that no longer works shows the bar once and stops probing", async () => {
  const control = { expire: false, rejectLogin: false };
  const app = await open("../FixtureKeepAlive.tsx", {
    network: dsmRoutes({ auth: "no-otp", acceptPassword: PASSWORD, control }),
    ...VIEWPORT,
  });

  await signIn(app);

  control.expire = true;
  control.rejectLogin = true;
  await app.wait(FIRST_PROBE_MS + 5_000);

  await app.waitFor("id:relogin-banner", { timeout: 20_000 });
  expect(app.texts().some((text) => text.includes("保存的密码不能用了"))).toBe(true);
  expect(app.texts().some((text) => text.includes("请重新登录"))).toBe(true);
  // Not a page: the grid and its cached thumbnails are still there.
  expect(app.shows("id:photo-grid")).toBe(true);
  expect(app.shows("id:password-input")).toBe(false);

  // One attempt, then quiet: the next probe would have been due by now, and it did
  // not happen.
  const attempts = logins(app).length;
  expect(attempts).toBe(2);
  await app.wait(TWO_MINUTES);
  expect(logins(app).length).toBe(attempts);

  // The button opens the prefilled form, with the plain sign-in label: no account is
  // being switched here.
  await app.press("id:relogin-open");
  await app.waitFor("id:switch-url", { timeout: 20_000 });
  expect(app.value("id:switch-account-input")).toBe("fixture");
  expect(app.texts()).toContain("登录");
  expect(app.texts()).not.toContain("切换并登录");
});
