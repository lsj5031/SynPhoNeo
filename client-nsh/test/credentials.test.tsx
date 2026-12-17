// The DSM password in the system keychain (a memory store in these tests): saved
// once, under a key that names the NAS and account only as a hash, and never in a
// file the app writes. A machine without a store still logs in and says why.
import { expect, open, test } from "nsh/test";
import { dsmRoutes } from "./fixtures/dsm";

const VIEWPORT = { width: 1280, height: 860 };
const PASSWORD = "fixture-password";

test("a login keeps the password in the store under a hashed key, and no file holds it", async () => {
  const app = await open("../FixtureVault.tsx", { clock: {},
    network: dsmRoutes({ auth: "no-otp" }),
    ...VIEWPORT,
  });

  await app.waitFor("id:password-input", { timeout: 20_000 });
  // The form says where the password goes: hover help on the box, which a reader also
  // hears as its name — not a paragraph under it.
  await app.waitUntil(
    () => (app.accessibility("id:remember-password")?.label ?? "").includes("密码保存在系统密钥库"),
    { timeout: 10_000 },
  );
  expect(app.shows("id:vault-note")).toBe(false);

  await app.type("id:password-input", PASSWORD);
  await app.press("id:password-submit");
  await app.waitFor("id:tile", { timeout: 20_000 });

  await app.waitFor("text:store:yes", { timeout: 10_000 });
  // `dsm-password:` + the 64-char identity hash, and the key itself names neither
  // the address, the account nor the password.
  await app.waitFor("text:key:ok", { timeout: 10_000 });
  // The session file, months.json and view.json were all written by now; none has it,
  // and no console line carries it either.
  await app.waitFor("text:leak:no", { timeout: 10_000 });
  await app.waitFor("text:logs:clean", { timeout: 10_000 });
  expect(app.texts()).toContain("vault:ready");
  expect(app.texts()).not.toContain("store:no");
});

test("turning 「记住这台 NAS 的密码」 off deletes the entry on the next login", async () => {
  const app = await open("../FixtureVault.tsx", { clock: {},
    network: dsmRoutes({ auth: "no-otp" }),
    ...VIEWPORT,
  });

  await app.waitFor("id:password-input", { timeout: 20_000 });
  await app.type("id:password-input", PASSWORD);
  await app.press("id:password-submit");
  await app.waitFor("id:tile", { timeout: 20_000 });
  await app.waitFor("text:store:yes", { timeout: 10_000 });

  await app.press("id:switch-account");
  await app.waitFor("id:switch-url", { timeout: 20_000 });
  await app.press("id:remember-password");
  expect(app.texts()).toContain("☐");
  expect(app.texts()).toContain("记住这台 NAS 的密码");

  await app.type("id:password-input", PASSWORD);
  await app.press("id:switch-submit");
  await app.waitFor("id:tile", { timeout: 20_000 });
  // The login worked and the entry is gone: nothing on this machine remembers it.
  await app.waitFor("text:store:no", { timeout: 10_000 });
  await app.waitFor("text:leak:no", { timeout: 10_000 });
  await app.waitFor("text:logs:clean", { timeout: 10_000 });
});

test("a machine without a keychain says why, and the login still works", async () => {
  const app = await open("../FixtureVaultDown.tsx", { clock: {},
    network: dsmRoutes({ auth: "no-otp" }),
    ...VIEWPORT,
  });

  await app.waitFor("id:password-input", { timeout: 20_000 });
  await app.waitUntil(
    () => app.texts().some((text) => text.includes("没有可用的系统密钥库") && text.includes("下次启动要重新输入")),
    { timeout: 10_000 },
  );

  await app.type("id:password-input", PASSWORD);
  await app.press("id:password-submit");
  // No crash, no second prompt: the session works, only the store was skipped.
  await app.waitFor("id:tile", { timeout: 20_000 });
  expect(app.shows("id:password-input")).toBe(false);
  expect(app.texts().some((text) => text.includes("没有可用的系统密钥库"))).toBe(false);
});
