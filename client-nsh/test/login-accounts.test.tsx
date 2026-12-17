// Choosing an account is choosing where the password goes: each row names its NAS,
// and the login that follows is sent to that NAS's address, not to the one the form
// happened to show. The pair that signed in leads the list the next start reads.
import { expect, open, test } from "nsh/test";
import { dsmRoutes, ENDPOINT, loginRequests } from "./fixtures/dsm";

const VIEWPORT = { width: 1280, height: 860 };
const PASSWORD = "fixture-password";
const SECOND = "http://nas2.local:5001";

function logins(app: Awaited<ReturnType<typeof open>>) {
  return loginRequests(app.requests()).filter((request) => (request.body ?? "").includes("method=login"));
}

/** The fixture NAS, and the second NAS the saved list names: same answers, other host. */
function twoHosts() {
  const routes = dsmRoutes({ auth: "no-otp" });
  return { ...routes, [`POST ${SECOND}/webapi/entry.cgi*`]: routes[ENDPOINT] };
}

test("the second saved account signs in to its own NAS, and heads the list afterwards", async () => {
  const app = await open("../FixtureLogin.tsx", { clock: {}, network: twoHosts(), ...VIEWPORT });

  await app.waitFor("id:login-url", { timeout: 20_000 });
  // The form starts on the last pair used.
  expect(app.value("id:login-url")).toBe("http://127.0.0.1:5099");
  expect(app.value("id:login-account")).toBe("alpha");

  await app.press("id:login-account-picker");
  await app.waitFor("id:login-accounts", { timeout: 10_000 });
  // Each row says which machine it is: the account alone names nothing.
  expect(app.texts()).toContain("beta @ nas2.local:5001");

  await app.press("id:login-recent-1");
  expect(app.value("id:login-url")).toBe(SECOND);
  expect(app.value("id:login-account")).toBe("beta");

  await app.type("id:password-input", PASSWORD);
  await app.press("id:password-submit");
  await app.waitFor("id:tile", { timeout: 20_000 });

  // The login went to the NAS the row named, for the account the row named.
  const login = logins(app)[0];
  expect(login.url.startsWith(`${SECOND}/`)).toBe(true);
  expect(new URLSearchParams(login.body ?? "").get("account")).toBe("beta");

  // And that pair is now what the next start opens with, first in its list.
  await app.waitUntil(
    () => app.texts().some((text) => text.startsWith(`saved:${SECOND} beta`)),
    { timeout: 10_000 },
  );
  expect(app.texts()).toContain(
    `saved:${SECOND} beta beta@${SECOND} alpha@http://127.0.0.1:5099`,
  );
});
