// 43. The first-run setup form with its first field focused.
import { test } from "nsh/test";
import { openFirstRun, shotPair } from "./lib";

test("the focused setup field", async () => {
  const app = await openFirstRun();
  await app.type("id:setup-url", "192.168.1.10:5000");
  await app.wait(400);
  await shotPair(app, "43-setup-focus", undefined, 250);
}, 120_000);
