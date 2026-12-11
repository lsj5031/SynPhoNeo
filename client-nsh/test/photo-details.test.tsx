// The details line under a photo: a capture date reads there when the file has one,
// and a file without one shows no empty field.
import { expect, open, test } from "nsh/test";
import { dsmRoutes } from "./fixtures/dsm";

const VIEWPORT = { width: 1280, height: 860 };
const PASSWORD = "fixture-password";

async function openDetails(options: Parameters<typeof dsmRoutes>[0]) {
  const app = await open("../FixtureApp.tsx", {
    network: dsmRoutes({ auth: "no-otp", ...options }),
    ...VIEWPORT,
  });
  await app.waitFor("id:password-input", { timeout: 20_000 });
  await app.type("id:password-input", PASSWORD);
  await app.press("id:password-submit");
  await app.waitFor("label:IMG_00001.jpg", { timeout: 20_000 });
  await app.press("label:IMG_00001.jpg");
  await app.waitFor("id:viewer-image", { timeout: 20_000 });
  await app.press("id:info-toggle");
  return app;
}

test("a photo with a capture date shows it in the details line", async () => {
  const app = await openDetails({});

  await app.waitUntil(() => app.texts().some((text) => text.includes("2026-08-28")), {
    timeout: 20_000,
  });
  const line = app.texts().find((text) => text.includes("2026-08-28")) ?? "";
  // The date reads before the shooting information, not buried at the end.
  expect(line.indexOf("2026-08-28") < line.indexOf("X-T5")).toBe(true);
});

test("a photo without a capture date shows no empty field", async () => {
  const app = await openDetails({ exifDate: false });

  await app.waitUntil(() => app.texts().some((text) => text.includes("X-T5")), {
    timeout: 20_000,
  });
  const line = app.texts().find((text) => text.includes("X-T5")) ?? "";
  expect(line).not.toContain("2026-08-28");
  expect(line).not.toContain("undefined");
  expect(line).not.toContain("—");
  expect(line.startsWith(" · ")).toBe(false);
});
