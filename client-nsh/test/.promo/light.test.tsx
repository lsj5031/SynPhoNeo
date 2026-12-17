// Switches the running promo window back to the light appearance.
//
//   nsh test test/.promo/light.test.tsx --attach=8794
import { test, open } from "nsh/test";

test("the promo window goes light", async () => {
  const app = await open("../../App.tsx");
  await app.setColorScheme("light");
  await app.wait(300);
  console.log("[promo] light");
}, 60_000);
