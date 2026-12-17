// Login paths against the fixture NAS: password → code → grid, and the copy the
// NAS's error codes must produce. Each test opens its own app, so a field is only
// ever typed into once (the placeholder is then hidden by the value).
import { expect, open, test } from "nsh/test";
import { dsmRoutes, loginRequests, OTP_CODE, WRONG_OTP_CODE } from "./fixtures/dsm";
import { expectCount } from "./fixtures/counts";

const VIEWPORT = { width: 1280, height: 860 };
const PASSWORD = "fixture-password";

async function openLogin(scenario: Parameters<typeof dsmRoutes>[0] = {}) {
  return await open("../FixtureApp.tsx", { clock: {}, network: dsmRoutes(scenario), ...VIEWPORT });
}

async function submitPassword(app: Awaited<ReturnType<typeof openLogin>>) {
  await app.waitFor("id:password-input", { timeout: 20_000 });
  await app.type("id:password-input", PASSWORD);
  await app.press("id:password-submit");
}

test("password, then the code from the NAS's 403, then the grid", async () => {
  const app = await openLogin({ auth: "otp" });
  await submitPassword(app);

  await app.waitFor("id:otp-input", { timeout: 10_000 });
  expect(app.texts()).toContain("需要两步验证码");

  await app.type("id:otp-input", OTP_CODE);
  await app.press("id:otp-submit");

  await app.waitFor("label:IMG_00001.jpg", { timeout: 20_000 });
  expectCount(app, 20_000);

  // The login carried the recipe's parameters, in the gateway's order.
  const login = loginRequests(app.requests())[0];
  expect(login.body).toContain("api=SYNO.API.Auth");
  expect(login.body).toContain("version=6");
  expect(login.body).toContain("method=login");
  expect(login.body).toContain("account=fixture");
  expect(login.body).toContain("format=sid");
  expect(login.body).toContain("enable_device_token=yes");
  expect(login.body).toContain("device_name=SynPhoNeo");
});

test("a wrong code is reported in place, not as a dead end", async () => {
  const app = await openLogin({ auth: "otp" });
  await submitPassword(app);

  await app.waitFor("id:otp-input", { timeout: 10_000 });
  await app.type("id:otp-input", WRONG_OTP_CODE);
  await app.press("id:otp-submit");

  await app.waitUntil(() => app.texts().some((text) => text.includes("验证码不对")), {
    timeout: 10_000,
  });
  // Still asking for a code, with the field usable again.
  expect(app.count("id:otp-input")).toBe(1);
});

test("400 says the password is wrong and keeps the password step", async () => {
  const app = await openLogin({ auth: "bad-password" });
  await submitPassword(app);

  await app.waitUntil(() => app.texts().some((text) => text.includes("账号或密码不对")), {
    timeout: 10_000,
  });
  expect(app.count("id:password-input")).toBe(1);
  expect(app.count("id:otp-input")).toBe(0);
});

test("401 means the account is disabled, not a wrong password", async () => {
  const app = await openLogin({ auth: "disabled" });
  await submitPassword(app);

  await app.waitUntil(() => app.texts().some((text) => text.includes("这个账号被停用了")), {
    timeout: 10_000,
  });
});

test("402 means no Photos permission", async () => {
  const app = await openLogin({ auth: "no-photos" });
  await submitPassword(app);

  await app.waitUntil(() => app.texts().some((text) => text.includes("这个账号没有 Photos 权限")), {
    timeout: 10_000,
  });
});

test("406 asks for the code even before any password attempt is refused", async () => {
  const app = await openLogin({ auth: "forced-otp" });
  await submitPassword(app);

  await app.waitFor("id:otp-input", { timeout: 10_000 });
  expect(app.texts()).toContain("这个账号强制两步验证，请填验证码");
});
