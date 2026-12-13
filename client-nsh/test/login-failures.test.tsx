// Every way a login can fail, each with its own reason in the place it belongs:
// the address (a host with nothing behind it, a certificate, a port another service
// owns) or the password (refused, blocked IP). None of them is a dead end: the form
// keeps what was typed and the next press goes out again.
import { expect, open, test } from "nsh/test";
import { dsmRoutes, ENDPOINT, loginRequests } from "./fixtures/dsm";

const VIEWPORT = { width: 1280, height: 860 };
const PASSWORD = "fixture-password";

function logins(app: Awaited<ReturnType<typeof open>>) {
  return loginRequests(app.requests()).filter((request) => (request.body ?? "").includes("method=login"));
}

/** The fixture NAS, with every call failing the way a transport does. */
function failing(error: string) {
  return {
    ...dsmRoutes({ auth: "no-otp" }),
    [ENDPOINT]: () => ({ error }),
  };
}

async function submit(app: Awaited<ReturnType<typeof open>>) {
  await app.waitFor("id:password-input", { timeout: 20_000 });
  await app.type("id:password-input", PASSWORD);
  await app.press("id:password-submit");
}

test("a host with nothing behind it says so under the address, and the form stays usable", async () => {
  const app = await open("../FixtureLogin.tsx", {
    network: failing("connect refused (os error 10061)"),
    ...VIEWPORT,
  });

  await submit(app);
  await app.waitFor("id:login-address-error", { timeout: 20_000 });
  expect(app.texts().some((text) => text.includes("连不上这台 NAS"))).toBe(true);
  // The reason sits with the field it is about; the password was never refused.
  expect(app.shows("id:login-error")).toBe(false);
  expect(app.value("id:login-url")).toBe("http://127.0.0.1:5099");
  expect(app.value("id:login-account")).toBe("alpha");
  expect(app.value("id:password-input")).toBe(PASSWORD);

  // Not a dead end: the next press goes out again, once.
  await app.press("id:password-submit");
  await app.waitUntil(() => logins(app).length === 2, { timeout: 10_000 });
  expect(app.shows("id:password-submit")).toBe(true);
});

test("a certificate the system does not trust names its reason, and https is the way on", async () => {
  const app = await open("../FixtureLogin.tsx", {
    network: failing("tls handshake failed: certificate signed by unknown authority"),
    ...VIEWPORT,
  });

  await submit(app);
  await app.waitFor("id:login-address-error", { timeout: 20_000 });
  expect(app.texts().some((text) => text.includes("证书不受信任"))).toBe(true);
  // The reason, not just the fact.
  expect(app.texts().some((text) => text.includes("签发者不被系统认识"))).toBe(true);
  // The app never answers a certificate with a downgrade to http://.
  expect(app.texts().every((text) => !text.includes("改用 http"))).toBe(true);

  // The primary way on is this one machine's certificate, over the same address: the
  // same login is tried again.
  expect(app.shows("id:certificate-continue")).toBe(true);
  await app.press("id:certificate-continue");
  await app.waitUntil(() => logins(app).length === 2, { timeout: 10_000 });
  // That choice is remembered for this host, so the offer is not made again.
  await app.waitUntil(() => !app.shows("id:certificate-continue"), { timeout: 10_000 });
});

test("a port answered by something else says it is not DSM", async () => {
  const app = await open("../FixtureLogin.tsx", {
    network: {
      ...dsmRoutes({ auth: "no-otp" }),
      [ENDPOINT]: () => ({ headers: { "content-type": "text/html" }, body: "<html>router</html>" }),
    },
    ...VIEWPORT,
  });

  await submit(app);
  await app.waitFor("id:login-address-error", { timeout: 20_000 });
  expect(app.texts().some((text) => text.includes("这个地址回答的不是 DSM"))).toBe(true);
});

test("an IP blocked by DSM says that, not that the password is wrong", async () => {
  const app = await open("../FixtureLogin.tsx", {
    network: dsmRoutes({ auth: "ip-blocked" }),
    ...VIEWPORT,
  });

  await submit(app);
  await app.waitFor("id:login-error", { timeout: 20_000 });
  expect(app.texts().some((text) => text.includes("这个 IP 被 NAS 封了"))).toBe(true);
  // A blocked address is not the address field's problem, and the password stays.
  expect(app.shows("id:login-address-error")).toBe(false);
  expect(app.value("id:login-account")).toBe("alpha");
  expect(app.value("id:password-input")).toBe(PASSWORD);
  expect(app.count("id:otp-input")).toBe(0);
});
