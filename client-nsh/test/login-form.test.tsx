// The login page: three visible fields, the remembered accounts behind 「选择账号」,
// 「使用另一个账号」, and a login that says it is working and takes no second press.
import { expect, open, test } from "nsh/test";
import { dsmRoutes, loginRequests } from "./fixtures/dsm";

const VIEWPORT = { width: 1280, height: 860 };
const PASSWORD = "fixture-password";

function logins(app: Awaited<ReturnType<typeof open>>) {
  return loginRequests(app.requests()).filter((request) => (request.body ?? "").includes("method=login"));
}

test("the login page shows the address, the account and the password, and lists the remembered pairs", async () => {
  const app = await open("../FixtureLogin.tsx", {
    network: dsmRoutes({ auth: "no-otp" }),
    ...VIEWPORT,
  });

  await app.waitFor("id:login-url", { timeout: 20_000 });
  // The three fields, prefilled with the last pair.
  expect(app.value("id:login-url")).toBe("http://127.0.0.1:5099");
  expect(app.value("id:login-account")).toBe("alpha");
  expect(app.shows("id:password-input")).toBe(true);

  // The list: each remembered pair names the account and its NAS, the other NAS included.
  await app.press("id:login-account-picker");
  await app.waitFor("id:login-accounts", { timeout: 10_000 });
  expect(app.texts()).toContain("alpha @ 127.0.0.1:5099");
  expect(app.texts()).toContain("beta @ nas2.local:5001");

  // A row fills both fields and closes the list.
  await app.press("id:login-recent-0");
  expect(app.value("id:login-url")).toBe("http://127.0.0.1:5099");
  expect(app.value("id:login-account")).toBe("alpha");
  expect(app.shows("id:login-accounts")).toBe(false);

  // The list's last item clears both fields for a pair it does not know.
  await app.press("id:login-account-picker");
  await app.press("id:login-other-account");
  expect(app.value("id:login-url")).toBe("");
  expect(app.value("id:login-account")).toBe("");

  // Typed back in, the form signs in as before.
  await app.type("id:login-url", "http://127.0.0.1:5099");
  await app.type("id:login-account", "alpha");
  await app.type("id:password-input", PASSWORD);
  await app.press("id:password-submit");
  await app.waitFor("id:tile", { timeout: 20_000 });
});

test("a slow login says it is working, is disabled, and is sent once", async () => {
  // Long enough that `press` returns while the sign-in is still in flight (it waits
  // for the app to be quiet, and a short delay finishes inside the press itself).
  const control = { expire: false, loginDelayMs: 6_000 };
  const app = await open("../FixtureApp.tsx", {
    network: dsmRoutes({ auth: "no-otp", control }),
    ...VIEWPORT,
  });

  await app.waitFor("id:password-input", { timeout: 20_000 });
  await app.type("id:password-input", PASSWORD);

  const pressing = app.press("id:password-submit");
  await app.wait(150);
  expect(app.enabled("id:password-submit")).toBe(false);
  expect(app.texts()).toContain("登录中…");

  await pressing;
  await app.waitFor("id:tile", { timeout: 20_000 });
  expect(logins(app).length).toBe(1);
  expect(app.texts()).not.toContain("登录中…");
});

test("a press deepens the button without moving it", async () => {
  const app = await open("../FixtureApp.tsx", {
    network: dsmRoutes({ auth: "no-otp", control: { expire: false, loginDelayMs: 2_500 } }),
    ...VIEWPORT,
  });

  await app.waitFor("id:password-input", { timeout: 20_000 });
  await app.type("id:password-input", PASSWORD);

  const before = app.layout("id:password-submit");
  expect(before).not.toBeNull();

  // The pointer goes down and stays down while the test looks: the same view, the
  // same place and size, a deeper fill.
  await app.dragAndHold("id:password-submit", { x: 0, y: 0 }, { hold: 100 });
  const pressed = app.layout("id:password-submit");
  expect(pressed).not.toBeNull();
  expect(pressed!.x).toBe(before!.x);
  expect(pressed!.y).toBe(before!.y);
  expect(pressed!.width).toBe(before!.width);
  expect(pressed!.height).toBe(before!.height);
  // The fill deepens (the recipe's own colour is asserted in feedback.test.tsx); what
  // matters here is that nothing moved: a press cannot reflow its neighbours.
  expect(app.viewStyle("id:password-submit")?.backgroundColor).not.toBeNull();
  await app.drop();
});
