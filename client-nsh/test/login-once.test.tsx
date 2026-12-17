// Log in once: a start with the password in the store asks nothing and opens the
// library. A stored password the NAS no longer accepts comes back as a form that says
// why — with the account still filled in, and one new password away from the grid.
import { expect, open, test } from "nsh/test";
import { dsmRoutes, loginRequests } from "./fixtures/dsm";

const VIEWPORT = { width: 1280, height: 860 };
const PASSWORD = "fixture-password";

function logins(app: Awaited<ReturnType<typeof open>>) {
  return loginRequests(app.requests()).filter((request) => (request.body ?? "").includes("method=login"));
}

test("a stored password signs in by itself: no field, no prompt, the library opens", async () => {
  const app = await open("../FixtureStoredLogin.tsx", { clock: {},
    network: dsmRoutes({ auth: "no-otp" }),
    ...VIEWPORT,
  });

  await app.waitFor("id:tile", { timeout: 20_000 });
  // No password field was ever on screen, and exactly one login went out: the one the
  // store's password paid for.
  expect(app.count("id:password-input")).toBe(0);
  expect(logins(app).length).toBe(1);
  expect(new URLSearchParams(logins(app)[0].body ?? "").get("passwd")).toBe("an-old-password");
  // The session it got is written, so the next start resumes without even a login.
  await app.waitFor("text:session:sid", { timeout: 10_000 });
});

test("a stored password that no longer works comes back with the reason and a usable form", async () => {
  const app = await open("../FixtureStoredLogin.tsx", { clock: {},
    // The NAS accepts `fixture-password`; the store kept another one.
    network: dsmRoutes({ auth: "no-otp", acceptPassword: PASSWORD }),
    ...VIEWPORT,
  });

  await app.waitFor("id:password-input", { timeout: 20_000 });
  expect(app.texts().some((text) => text.includes("保存的密码不能用了"))).toBe(true);
  // The address and the account stay; the field asking for the one new thing is empty
  // and has the keyboard, so Enter is the whole retry.
  expect(app.value("id:login-url")).toBe("http://127.0.0.1:5099");
  expect(app.value("id:login-account")).toBe("fixture");
  expect(app.value("id:password-input")).toBe("");

  await app.type("id:password-input", PASSWORD);
  await app.submit("id:password-input");
  await app.waitFor("id:tile", { timeout: 20_000 });
});
