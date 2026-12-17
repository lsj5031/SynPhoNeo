// 退出登录 and 忘记密码 are two actions in one place: signing out keeps the stored
// password (log in once), and deleting it takes a second press on its own button,
// in the same form, with nothing to dismiss.
import { expect, open, test } from "nsh/test";
import { dsmRoutes } from "./fixtures/dsm";

const VIEWPORT = { width: 1280, height: 860 };
const PASSWORD = "fixture-password";

test("signing out keeps the password, and 忘记密码 takes a second press to delete it", async () => {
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

  // Signed out, and the password is still there — which the line under the form says.
  expect(app.texts().some((text) => text.includes("密码还在系统密钥库"))).toBe(true);
  await app.clock!.runFor(400);
  expect(app.texts()).toContain("store:yes");

  // The first press only says what the second one does; nothing is deleted.
  await app.press("id:forget-password");
  await app.waitUntil(() => app.texts().some((text) => text.includes("再按一次，密码就从系统密钥库删掉")));
  expect(app.texts()).toContain("再按一次");
  await app.clock!.runFor(400);
  expect(app.texts()).toContain("store:yes");

  // The second press deletes it, and the form says what the next start will ask.
  await app.press("id:forget-password");
  await app.waitFor("text:store:no", { timeout: 10_000 });
  await app.waitUntil(() =>
    app.texts().some((text) => text.includes("已忘记这台 NAS 的密码，下次启动要重新输入")),
  );
  // Nothing was logged or leaked on the way: the store is the only place it ever was.
  expect(app.texts()).toContain("leak:no");
  expect(app.texts()).toContain("logs:clean");
});
