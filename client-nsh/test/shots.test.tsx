// Screenshots for README-nsh.md. Only a real platform draws the app, so this test
// is a no-op headless and writes PNGs under:
//   nsh test test/shots.test.tsx --target windows
import { open, test } from "nsh/test";
import { dsmRoutes, OTP_CODE } from "./fixtures/dsm";
import { goAlbums, goTimeline } from "./fixtures/nav";

const PASSWORD = "fixture-password";

test("login, code screen, grid and viewer", async () => {
  const app = await open("../FixtureApp.tsx", {
    network: dsmRoutes({ auth: "otp" }),
    width: 1280,
    height: 860,
  });

  await app.waitFor("id:password-input", { timeout: 20_000 });

  // Headless runs cannot draw the app: screenshot rejects, and the test is done.
  try {
    await app.screenshot("docs/screenshots/login.png");
  } catch (error) {
    console.log(`[shots] skipped, no drawing platform: ${error instanceof Error ? error.message : error}`);
    return;
  }

  await app.type("id:password-input", PASSWORD);
  await app.press("id:password-submit");

  await app.waitFor("id:otp-input", { timeout: 10_000 });
  await app.screenshot("docs/screenshots/otp.png");

  await app.type("id:otp-input", OTP_CODE);
  await app.press("id:otp-submit");

  await app.waitFor("label:IMG_00001.jpg", { timeout: 20_000 });
  await app.screenshot("docs/screenshots/grid.png");

  // 文件夹树是浮层：开与合的网格完全一样，这两张图就是那条证据。
  await app.press("id:folder-toggle");
  await app.waitFor("id:folder-panel", { timeout: 10_000 });
  await app.waitFor("id:folder-node-90", { timeout: 10_000 });
  await app.screenshot("docs/screenshots/folder-overlay-open.png");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:folder-panel"), { timeout: 10_000 });
  await app.screenshot("docs/screenshots/folder-overlay-closed.png");

  // 相册：列表、相册里的真网格、以及同一盏灯箱。
  await goAlbums(app);
  await app.waitFor("id:album-8", { timeout: 10_000 });
  await app.screenshot("docs/screenshots/album-list.png");
  await app.press("id:album-8");
  await app.waitFor("id:album-photos", { timeout: 10_000 });
  await app.waitUntil(() => app.shows("id:tile"), { timeout: 15_000 });
  // The tiles exist before their bytes do: a screenshot taken now would be empty boxes.
  await app.waitFor("id:tile-image", { timeout: 15_000 });
  await app.wait(1200);
  await app.screenshot("docs/screenshots/album-grid.png");
  await app.press("id:tile >> nth=0");
  await app.waitUntil(() => app.texts().some((text) => text.includes("IMG_00001.jpg")), { timeout: 10_000 });
  await app.waitFor("id:viewer-image", { timeout: 15_000 });
  await app.wait(600);
  await app.screenshot("docs/screenshots/album-grid-viewer.png");
  await app.keyboard.press("escape");
  await goTimeline(app);
  await app.waitFor("id:photo-grid", { timeout: 10_000 });

  // The month bar, the toolbar icons and a filter panel's Chinese (type names and
  // counts) in one frame: what the fonts have to keep readable.
  await app.press("id:type-toggle");
  await app.waitFor("id:type-option-0", { timeout: 10_000 });
  await app.screenshot("docs/screenshots/text-cn.png");
  await app.press("id:type-toggle");

  await app.press("label:IMG_00001.jpg");
  await app.waitUntil(() => app.texts().some((text) => text.includes("IMG_00001.jpg")));
  await app.screenshot("docs/screenshots/viewer.png");
});

test("the switch-account entry and form, and the four states", async () => {
  const app = await open("../FixtureSwitch.tsx", {
    network: dsmRoutes({
      auth: "no-otp",
      accounts: {
        fixture: { total: 24, buckets: [{ year: 2026, month: 8, count: 24 }] },
        second: { total: 7, buckets: [{ year: 2026, month: 7, count: 7 }] },
      },
    }),
    width: 1280,
    height: 860,
  });

  await app.waitFor("id:tile", { timeout: 20_000 });
  try {
    // The toolbar entry, with the pointer resting on it: its hover state in frame.
    await app.hover("id:switch-account");
    await app.screenshot("docs/screenshots/switch-entry.png");
  } catch (error) {
    console.log(`[shots] skipped, no drawing platform: ${error instanceof Error ? error.message : error}`);
    return;
  }

  await app.press("id:switch-account");
  await app.waitFor("id:switch-url", { timeout: 20_000 });
  await app.screenshot("docs/screenshots/switch-account.png");

  // Hover and pressed cannot be held on a real window from a test, so the states
  // are drawn by a fixture that paints the same recipe on the same widgets.
  const states = await open("../FixtureStates.tsx", { width: 980, height: 620 });
  await states.waitFor("text:可点元素的四态", { timeout: 20_000 });
  await states.screenshot("docs/screenshots/button-states.png");
});

test("the login page, its account list, and the state matrix", async () => {
  const login = await open("../FixtureLogin.tsx", {
    network: dsmRoutes({ auth: "no-otp" }),
    width: 1280,
    height: 860,
  });

  await login.waitFor("id:login-url", { timeout: 20_000 });
  try {
    await login.screenshot("docs/screenshots/login-fields.png");
    await login.press("id:login-account-picker");
    await login.waitFor("id:login-accounts", { timeout: 10_000 });
    await login.screenshot("docs/screenshots/login-account-picker.png");
  } catch (error) {
    console.log(`[shots] skipped, no drawing platform: ${error instanceof Error ? error.message : error}`);
    return;
  }

  const matrix = await open("../FixtureButtons.tsx", { width: 1100, height: 760 });
  await matrix.waitFor("id:matrix-note", { timeout: 20_000 });
  await matrix.screenshot("docs/screenshots/button-matrix.png");
});

// The three pictures of the top of the UI at 2200 x 1300, for the round that made
// the place bar a path: the library, one album, and the folder overlay open.
test("the path, an album and the folder overlay at 2200 x 1300", async () => {
  const app = await open("../FixtureApp.tsx", {
    network: dsmRoutes({ auth: "no-otp" }),
    width: 2200,
    height: 1300,
  });
  await app.waitFor("id:password-input", { timeout: 20_000 });
  await app.type("id:password-input", PASSWORD);
  await app.press("id:password-submit");
  await app.waitFor("label:IMG_00001.jpg", { timeout: 20_000 });
  await app.waitFor("id:tile-image", { timeout: 20_000 });
  await app.wait(700);

  try {
    await app.screenshot("docs/screenshots/ui-place-library.png");
  } catch (error) {
    console.log(`[shots] skipped, no drawing platform: ${error instanceof Error ? error.message : error}`);
    return;
  }

  // One album: its photos, the count, and the path that says whose list it is.
  await goAlbums(app);
  await app.waitFor("id:album-8", { timeout: 20_000 });
  await app.press("id:album-8");
  await app.waitFor("id:album-photos", { timeout: 20_000 });
  await app.waitFor("id:tile-image", { timeout: 20_000 });
  await app.wait(700);
  await app.screenshot("docs/screenshots/ui-place-album.png");

  // The folder overlay, open over the same grid.
  await goTimeline(app);
  await app.waitFor("id:photo-grid", { timeout: 10_000 });
  await app.press("id:folder-toggle");
  await app.waitFor("id:folder-node-90", { timeout: 20_000 });
  await app.wait(400);
  await app.screenshot("docs/screenshots/ui-place-folders.png");
});

// `docs/screenshots/pressed-real.png` is not taken here: the test agent runs one
// step at a time, so a screenshot always lands after `longPress` has lifted (the
// frame it gets is the form after the press, not the press). The committed frame
// comes from photographing the real window while the pointer was held, from another
// process: see "截图" in README-nsh.md.
