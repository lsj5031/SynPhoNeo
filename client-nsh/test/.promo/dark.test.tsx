// Switches the running promo window to the dark appearance, as the system does.
//
//   nsh test test/.promo/dark.test.tsx --attach=8794
import { test, open } from "nsh/test";

test("the promo window goes dark", async () => {
  const app = await open("../../App.tsx");
  await app.setColorScheme("dark");
  await app.wait(300);
  console.log("[promo] dark");
}, 60_000);
