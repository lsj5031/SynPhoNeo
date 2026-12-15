// The sign-in screen, on a first run, with the password filled in.
//
// This is the one flow that needs no NAS. `scripts/visual.sh` starts a fresh
// development window on an empty data directory, so this is the app's own start
// path on a new machine: the setup form comes first, then the login page. Nothing
// is handed to a component, and no account is remembered, so the picker has
// nothing to list and does not show.
import { test } from "nsh/test";
import { openFirstRun, shotPair } from "./lib";

/** The demo address the README shows over https, so no plaintext warning is up. */
const ADDRESS = "https://192.168.1.10:5001";
const ACCOUNT = "home";

test("the sign-in screen, on a first run", async () => {
  const app = await openFirstRun();
  await app.type("id:setup-url", ADDRESS);
  await app.type("id:setup-account", ACCOUNT);
  await app.press("id:setup-save");
  // The app saved the pair and shows the login page it always had.
  await app.waitFor("id:login-url", { timeout: 60_000 });
  await app.type("id:password-input", "demo-password");
  await app.wait(500);
  await shotPair(app, "07-login", undefined, 500);
}, 180_000);
