// A plaintext NAS: the login page says which scheme and port are in use, the password
// waits for a yes that names what happens to it, and the yes is kept for that host.
import { expect, open, test } from "nsh/test";
import { PLAINTEXT_WARNING } from "../src/security";
import { dsmRoutes, loginRequests } from "./fixtures/dsm";

const VIEWPORT = { width: 1280, height: 860 };
const PASSWORD = "fixture-password";

function logins(app: Awaited<ReturnType<typeof open>>) {
  return loginRequests(app.requests()).filter((request) => (request.body ?? "").includes("method=login"));
}

test("an http:// login waits for a yes, then goes and keeps that host", async () => {
  const app = await open("../FixturePlaintext.tsx", { clock: {},
    network: dsmRoutes({ auth: "no-otp" }),
    ...VIEWPORT,
  });

  await app.waitFor("id:password-input", { timeout: 20_000 });
  // The warning card says what an http:// password means, once: the grey scheme line
  // does not repeat it while the card is up.
  expect(app.shows("id:login-scheme")).toBe(false);
  expect(app.texts()).not.toContain("http://127.0.0.1:5099 · 明文连接，密码不加密");
  expect(app.shows("id:plaintext-warning")).toBe(true);
  expect(app.texts()).toContain(PLAINTEXT_WARNING);
  // The safe answer is offered first, in the same place.
  expect(app.shows("id:plaintext-upgrade")).toBe(true);

  await app.type("id:password-input", PASSWORD);
  await app.press("id:password-submit");
  await app.waitFor("id:login-address-error", { timeout: 10_000 });

  // Nothing went out: the password waits for the yes, and the form says so.
  expect(logins(app).length).toBe(0);
  expect(app.texts().some((text) => text.includes("先确认明文发送"))).toBe(true);
  expect(app.shows("id:plaintext-warning")).toBe(true);

  // The yes: the password that was waiting goes out, and the host is remembered.
  await app.press("id:plaintext-continue");
  await app.waitFor("id:tile", { timeout: 20_000 });
  expect(logins(app).length).toBe(1);
  await app.waitUntil(
    () => app.texts().some((text) => text.startsWith("saved:http://127.0.0.1:5099")),
    { timeout: 10_000 },
  );
  expect(app.texts()).toContain("saved:http://127.0.0.1:5099 127.0.0.1:5099");

  // Inside, the window carries no standing line about the connection: the plaintext
  // warning was said once, on the login page, and the chrome does not repeat it.
  expect(app.shows("id:connection-line")).toBe(false);
  expect(app.texts().some((text) => text.includes("明文连接"))).toBe(false);
});
