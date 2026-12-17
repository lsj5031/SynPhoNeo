// Switching account: the toolbar entry, the editable address + account + password
// form it opens, and what the next login writes. The stub hands each account its
// own sid and its own library, so "the new account's data" is a number on screen.
import { expect, open, test } from "nsh/test";
import { identityOf } from "../src/months";
import { dsmRoutes, loginRequests } from "./fixtures/dsm";

const VIEWPORT = { width: 1280, height: 860 };
const URL = "http://127.0.0.1:5099";
const FIRST = identityOf(URL, "fixture");
const SECOND = identityOf(URL, "second");

const network = () =>
  dsmRoutes({
    auth: "no-otp",
    accounts: {
      fixture: { total: 24, buckets: [{ year: 2026, month: 8, count: 24 }] },
      second: { total: 7, buckets: [{ year: 2026, month: 7, count: 7 }] },
    },
  });

/** The switch form's three fields, from the grid, in the order a user meets them. */
async function openSwitchForm(app: Awaited<ReturnType<typeof open>>) {
  await app.press("id:switch-account");
  await app.waitFor("id:switch-url", { timeout: 20_000 });
}

test("切换账号 sits on the main screen and opens the form with the old values filled in", async () => {
  const app = await open("../FixtureSwitch.tsx", { clock: {}, network: network(), ...VIEWPORT });
  await app.waitFor("id:tile", { timeout: 20_000 });

  // Reachable without a menu, and named what it does.
  expect(app.texts()).toContain("切换账号");

  await openSwitchForm(app);
  expect(app.texts()).toContain("切换并登录");

  // The address and the account are the saved ones and editable; the password is new.
  expect(app.value("id:switch-url")).toBe(URL);
  expect(app.value("id:switch-account-input")).toBe("fixture");
  expect(app.shows("id:password-input")).toBe(true);

  // The session and the month structure are gone (the months' identity is the
  // address and the account, so another account rebuilds it).
  await app.waitFor("text:session:none", { timeout: 10_000 });
  await app.waitFor("text:months:none", { timeout: 10_000 });
  // Nothing of the old grid is left behind the form.
  expect(app.shows("id:photo-grid")).toBe(false);
});

test("another account logs in, the grid reloads and the months are written for it", async () => {
  const app = await open("../FixtureSwitch.tsx", { clock: {}, network: network(), ...VIEWPORT });
  await app.waitFor("id:tile", { timeout: 20_000 });
  await app.waitFor(`text:months:${FIRST}:24`, { timeout: 20_000 });
  await app.waitUntil(() => app.texts().includes("cleared:0"));

  await openSwitchForm(app);
  await app.clear("id:switch-account-input");
  await app.type("id:switch-account-input", "second");
  await app.type("id:password-input", "fixture-password");
  await app.press("id:switch-submit");

  // Logged in as the second account, and its library is what loads.
  await app.waitFor("id:tile", { timeout: 20_000 });
  await app.waitFor(`text:months:${SECOND}:7`, { timeout: 20_000 });
  expect(app.texts()).toContain(`identity:${SECOND}`);
  const logins = loginRequests(app.requests());
  expect(logins.some((request) => (request.body ?? "").includes("account=second"))).toBe(true);

  // The old account's thumbnails were dropped for the new one's.
  await app.waitUntil(() => app.texts().some((text) => text.startsWith("cleared:") && Number(text.slice(8)) >= 1));

  // And the count on screen is the second account's, not a page of the first's.
  expect(app.texts().some((text) => text.includes("7 张"))).toBe(true);
  expect(app.texts().some((text) => text.includes("24"))).toBe(false);
});

test("switching back to the first account works and does not report an error", async () => {
  const app = await open("../FixtureSwitch.tsx", { clock: {}, network: network(), ...VIEWPORT });
  await app.waitFor("id:tile", { timeout: 20_000 });

  await openSwitchForm(app);
  await app.clear("id:switch-account-input");
  await app.type("id:switch-account-input", "second");
  await app.type("id:password-input", "fixture-password");
  await app.press("id:switch-submit");
  await app.waitFor(`text:months:${SECOND}:7`, { timeout: 20_000 });

  await openSwitchForm(app);
  await app.clear("id:switch-account-input");
  await app.type("id:switch-account-input", "fixture");
  await app.type("id:password-input", "fixture-password");
  await app.press("id:switch-submit");

  await app.waitFor("id:tile", { timeout: 20_000 });
  // A full count again is allowed: the old cache was thrown away with the switch.
  await app.waitFor(`text:months:${FIRST}:24`, { timeout: 20_000 });
  expect(app.texts()).toContain(`identity:${FIRST}`);
  expect(app.texts()).not.toContain("登录已过期，请重新输入密码");
  expect(app.texts().some((text) => text.includes("没能连上 NAS"))).toBe(false);
});

test("an expired session lands on the switch form, not on the error page", async () => {
  const app = await open("../FixtureSwitch.tsx", { clock: {},
    network: dsmRoutes({ auth: "no-otp", expire: true }),
    ...VIEWPORT,
  });

  // The resumed session is swept by the NAS on the first heartbeat.
  await app.waitFor("id:switch-url", { timeout: 20_000 });
  expect(app.texts().some((text) => text.includes("登录已过期"))).toBe(true);
  expect(app.texts().some((text) => text.includes("没能连上 NAS"))).toBe(false);
  expect(app.value("id:switch-account-input")).toBe("fixture");
  await app.waitFor("text:session:none", { timeout: 10_000 });
});
