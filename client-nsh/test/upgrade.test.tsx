// The app id changed from `com.example.synphoneo` to `io.github.lsj5031.synphoneo`,
// so the data directory moved one folder over. An install from before that keeps
// its config: this start finds it in the old folder, copies it into the new one,
// and the login page names it. The old folder keeps its file, so a bad copy is
// recoverable.
import { expect, open, test } from "nsh/test";

const VIEWPORT = { width: 1280, height: 860 };

test("a config in the old data folder is read after the app id changed", async () => {
  const app = await open("../FixtureUpgrade.tsx", { ...VIEWPORT, clock: {} });

  await app.waitFor("id:login-url", { timeout: 20_000 });
  // The login page names what the old folder held, so the new data directory has it.
  expect(app.value("id:login-url")).toBe("http://192.168.1.10:5000");
  expect(app.value("id:login-account")).toBe("upgraded");
  // The form does not come back: the install was brought forward, not reset.
  expect(app.shows("id:setup-url")).toBe(false);

  // It said what it did, naming both folders, and the old folder still holds its file.
  const log = app.texts().find((text) => text.startsWith("log:"));
  expect(log).toContain("[upgrade] copied 2 files from");
  expect(log).toContain("com.example.synphoneo");
  expect(log).toContain("io.github.lsj5031.synphoneo");
  expect(app.texts()).toContain("old:old-config-kept");
});
