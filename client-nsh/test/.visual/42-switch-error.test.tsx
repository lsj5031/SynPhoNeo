// 42. The switch-account form with an address it will not take: the reason sits
// under the address field and the form stays editable.
import { test } from "nsh/test";
import { enterMockLibrary, openFixtureWindow, shotPair } from "./lib";

test("the switch form shows an address error", async () => {
  const app = await openFixtureWindow();
  await enterMockLibrary(app);
  await app.press("id:switch-account");
  await app.waitFor("id:switch-url", { timeout: 15_000 });
  await app.clear("id:switch-url");
  await app.type("id:switch-url", "ftp://127.0.0.1:5999");
  await app.press("id:switch-submit");
  await app.waitFor("id:switch-address-error", { timeout: 10_000 });
  await app.wait(400);
  await shotPair(app, "42-switch-error", undefined, 400);
}, 300_000);
