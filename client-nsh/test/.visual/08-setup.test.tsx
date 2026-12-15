// 8. The first-run address form, before anything is typed.
import { test } from "nsh/test";
import { openFirstRun, shotPair } from "./lib";

test("the setup form on a first run", async () => {
  const app = await openFirstRun();
  await shotPair(app, "08-setup", undefined, 600);
}, 120_000);
