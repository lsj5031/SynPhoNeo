// 45. The sign-in form's saved-account picker, open.
import { test } from "nsh/test";
import { openFixtureWindow, shotPair } from "./lib";
import type { App } from "./lib";

async function show(app: App) {
  if (app.shows("id:login-accounts")) return;
  await app.press("id:login-account-picker");
  await app.waitFor("id:login-accounts", { timeout: 10_000 });
  await app.wait(300);
}

test("the saved-account picker", async () => {
  const app = await openFixtureWindow();
  await app.waitFor("id:login-url", { timeout: 60_000 });
  await app.wait(500);
  await show(app);
  await shotPair(app, "45-login-picker", () => show(app), 350);
}, 120_000);
