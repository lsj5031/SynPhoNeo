// The sign-in screen, on a first run, with the account picker open.
//
// This is the one flow that needs no NAS. `scripts/visual.sh` starts a development
// window on an empty data directory, so this is the app's own start path on a new
// machine: the setup form comes first, then the login page. Nothing is handed to a
// component, and no account is remembered, so the picker lists what a first run has.
import { open, test } from "nsh/test";
import { SHOTS } from "./lib";

/** The demo address the README shows; the setup form turns it into http://…:5000. */
const ADDRESS = "192.168.1.10:5000";
const ACCOUNT = "home";

test("the sign-in screen, on a first run", async () => {
  const app = await open("../../App.tsx");
  // An empty data directory means the app asks for the address and the account.
  await app.waitFor("id:setup-url", { timeout: 60_000 });
  await app.setViewport(962, 670);
  await app.type("id:setup-url", ADDRESS);
  await app.type("id:setup-account", ACCOUNT);
  await app.press("id:setup-save");
  // The app saved the pair and shows the login page it always had.
  await app.waitFor("id:login-url", { timeout: 60_000 });
  await app.press("id:login-account-picker");
  await app.waitFor("id:login-accounts", { timeout: 15_000 });
  await app.wait(500);
  const path = `${SHOTS}/07-login.png`;
  await app.screenshot(path);
  console.log(`[visual] ${path}`);
}, 120_000);
