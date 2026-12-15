// 9. The setup form with an address it cannot use: the reason sits under the fields.
import { test } from "nsh/test";
import { openFirstRun, shotPair } from "./lib";

test("the setup form refuses an address it cannot use", async () => {
  const app = await openFirstRun();
  await app.type("id:setup-url", "ftp://nas");
  await app.type("id:setup-account", "home");
  await app.press("id:setup-save");
  await app.waitFor("id:setup-error", { timeout: 10_000 });
  await app.wait(300);
  await shotPair(app, "09-setup-error", undefined, 400);
}, 120_000);
