// The lightbox's bottom line: one EXIF line from `get_exif`, and 打开原图 pointing
// at the DSM download endpoint — with a word when the system cannot open it.
import { expect, open, test } from "nsh/test";
import { dsmRoutes } from "./fixtures/dsm";

const VIEWPORT = { width: 1280, height: 860 };
const PASSWORD = "fixture-password";

async function openPhoto() {
  const app = await open("../FixtureApp.tsx", { clock: {},
    network: dsmRoutes({ auth: "no-otp" }),
    ...VIEWPORT,
  });
  await app.waitFor("id:password-input", { timeout: 20_000 });
  await app.type("id:password-input", PASSWORD);
  await app.press("id:password-submit");
  await app.waitFor("label:IMG_00001.jpg", { timeout: 20_000 });
  await app.press("label:IMG_00001.jpg");
  return app;
}

test("the EXIF line shows what the NAS has, and 打开原图 opens the original", async () => {
  const app = await openPhoto();

  // The shooting information is behind 信息 (rule 2), not always on screen.
  expect(app.shows("id:exif-line")).toBe(false);
  await app.press("id:info-toggle");
  await app.waitUntil(
    () =>
      app.texts().some(
        (text) =>
          text.includes("X-T5") &&
          text.includes("f/2.8") &&
          text.includes("1/250s") &&
          text.includes("ISO 400") &&
          text.includes("4032×3024"),
      ),
    { timeout: 20_000 },
  );
  // I folds it away again, and the way to the original is outside the panel.
  await app.keyboard.press("i");
  await app.waitUntil(() => !app.shows("id:exif-line"), { timeout: 10_000 });
  expect(app.shows("id:open-original")).toBe(true);

  await app.press("id:open-original");
  const opened = app.openedUrls();
  expect(opened).toHaveLength(1);
  const url = opened[0] ?? "";
  expect(url).toContain("api=SYNO.Foto.Download");
  expect(url).toContain("method=download");
  // The first fixture photo's unit id.
  expect(url).toContain(encodeURIComponent(JSON.stringify([900000])));
  expect(app.shows("id:original-error")).toBe(false);
});

test("a URL the system cannot open says so instead of doing nothing", async () => {
  const app = await openPhoto();
  await app.waitFor("id:open-original", { timeout: 20_000 });

  await app.failOpenUrls("http://127.0.0.1:5099/*");
  await app.press("id:open-original");

  await app.waitFor("id:original-error", { timeout: 10_000 });
  expect(app.texts().some((text) => text.includes("打不开原图"))).toBe(true);
  expect(app.openedUrls()).toHaveLength(1);
});
