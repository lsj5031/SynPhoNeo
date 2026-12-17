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
  const app = await open("../FixtureLogin.tsx", { clock: {},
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
  // The delay follows the test's clock: the sign-in is still in flight when `press`
  // returns, and the clock moves it on only when the test asks.
  const control = { expire: false, loginDelayMs: 5_000 };
  const app = await open("../FixtureApp.tsx", { clock: {},
    network: dsmRoutes({ auth: "no-otp", control }),
    ...VIEWPORT,
  });

  await app.waitFor("id:password-input", { timeout: 20_000 });
  await app.type("id:password-input", PASSWORD);

  const pressing = app.press("id:password-submit");
  // The form saves the pair, then starts the sign-in: wait for the busy state.
  await app.waitUntil(() => !app.enabled("id:password-submit"), { timeout: 5_000 });
  expect(app.texts()).toContain("登录中…");

  await pressing;
  await app.waitFor("id:tile", { timeout: 20_000 });
  expect(logins(app).length).toBe(1);
  expect(app.texts()).not.toContain("登录中…");
}, 120_000);

test("an address typed in full signs in, and the pair is kept for the next start", async () => {
  const app = await open("../FixtureLogin.tsx", { clock: {},
    network: dsmRoutes({ auth: "no-otp" }),
    ...VIEWPORT,
  });

  await app.waitFor("id:login-url", { timeout: 20_000 });
  // Both fields emptied, the way 「使用另一个账号」 leaves them.
  await app.press("id:login-account-picker");
  await app.press("id:login-other-account");
  expect(app.value("id:login-url")).toBe("");

  // An http:// address names its own scheme, which is the one the fixture NAS answers.
  // (A bare host resolves to https now: test/connection.test.tsx holds that rule.)
  await app.type("id:login-url", "http://127.0.0.1:5099");
  await app.type("id:login-account", "alpha");
  await app.type("id:password-input", PASSWORD);
  await app.press("id:password-submit");
  await app.waitFor("id:tile", { timeout: 20_000 });

  const login = logins(app)[0];
  expect(login.url.startsWith("http://127.0.0.1:5099/")).toBe(true);
  // The address and the account are what the next start opens with, and the pair
  // leads the list it shows.
  await app.waitUntil(
    () => app.texts().some((text) => text.startsWith("saved:http://127.0.0.1:5099 alpha")),
    { timeout: 10_000 },
  );
  expect(app.texts()).toContain(
    "saved:http://127.0.0.1:5099 alpha alpha@http://127.0.0.1:5099 beta@http://nas2.local:5001",
  );
});

test("a host typed on its own is https with no orphan label, and a plaintext port shows the warning", async () => {
  const app = await open("../FixtureLogin.tsx", { clock: {},
    network: dsmRoutes({ auth: "no-otp" }),
    ...VIEWPORT,
  });

  await app.waitFor("id:login-url", { timeout: 20_000 });
  // A bare host is https on DSM's secure port. With no control to operate there is
  // no grey “加密连接” label between the address and the account field.
  await app.clear("id:login-url");
  await app.type("id:login-url", "nas.local");
  expect(app.texts()).not.toContain("加密连接");
  expect(app.shows("id:login-scheme")).toBe(false);

  // A plaintext port is the one way to http from a typed address: the warning card
  // and its one confirmation say so once, without a second grey line repeating it.
  await app.clear("id:login-url");
  await app.type("id:login-url", "nas.local:5000");
  expect(app.shows("id:login-scheme")).toBe(false);
  expect(app.texts()).not.toContain("http://nas.local:5000 · 明文连接，密码不加密");
  expect(app.shows("id:plaintext-warning")).toBe(true);
  // One action at a time: the safe upgrade first, the plaintext yes once a login asks.
  expect(app.shows("id:plaintext-continue")).toBe(false);
  expect(app.shows("id:plaintext-upgrade")).toBe(true);
});

test("Enter in the password field signs in, with no press on the button", async () => {
  const app = await open("../FixtureLogin.tsx", { clock: {},
    network: dsmRoutes({ auth: "no-otp" }),
    ...VIEWPORT,
  });

  await app.waitFor("id:login-url", { timeout: 20_000 });
  await app.type("id:login-account", "alpha");
  await app.type("id:password-input", PASSWORD);
  await app.submit("id:password-input");

  await app.waitFor("id:tile", { timeout: 20_000 });
  expect(logins(app).length).toBe(1);
});

test("the saved accounts come back whole with motion off, and Esc puts them away", async () => {
  const app = await open("../FixtureLogin.tsx", { clock: {},
    network: dsmRoutes({ auth: "no-otp" }),
    reducedMotion: true,
    ...VIEWPORT,
  });

  await app.waitFor("id:login-url", { timeout: 20_000 });
  await app.press("id:login-account-picker");
  // With the system's animations off, the list is whole at once: no half-faded row
  // is ever on screen, and it still lists both pairs.
  expect(app.viewStyle("id:login-accounts")?.opacity).toBe(1);
  expect(app.texts()).toContain("beta @ nas2.local:5001");

  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:login-accounts"), { timeout: 5_000 });
  // Out of the list, not out of the form.
  expect(app.shows("id:password-input")).toBe(true);
});

test("a press deepens the button without moving it", async () => {
  const app = await open("../FixtureApp.tsx", { clock: {},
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
