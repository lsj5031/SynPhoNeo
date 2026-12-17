// The details line under a photo: a capture date reads there when the file has one,
// and a file without one shows no empty field.
import { expect, open, test } from "nsh/test";
import { dsmRoutes, ENDPOINT } from "./fixtures/dsm";

const VIEWPORT = { width: 1280, height: 860 };
const PASSWORD = "fixture-password";

async function openDetails(options: Parameters<typeof dsmRoutes>[0]) {
  const app = await open("../FixtureApp.tsx", { clock: {},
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

async function openDetailsAt(network: Parameters<typeof dsmRoutes>[0] | Record<string, unknown>, viewport = VIEWPORT) {
  const app = await open("../FixtureApp.tsx", { clock: {},
    network: network as ReturnType<typeof dsmRoutes>,
    ...viewport,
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

test("in the narrow window the details line keeps the full size before the zoom controls", async () => {
  // A short line like the real library's: date and size only, so the only reason to
  // cut it is the bar squeezing the left group against the next arrow.
  const base = dsmRoutes({ auth: "no-otp" });
  const handler = base[ENDPOINT];
  const network = {
    ...base,
    [ENDPOINT]: async (request: { url: string; body?: string | null }) => {
      const params = new URLSearchParams(request.body ?? "");
      if (params.get("api") === "SYNO.Foto.Browse.Item" && params.get("method") === "get_exif") {
        return {
          body: {
            success: true,
            data: { list: [{ id: 900000, exif: [{ key: "Date and Time", value: "2026:08:28 23:37:34" }] }] },
          },
        };
      }
      return handler(request);
    },
  };
  const app = await openDetailsAt(network, { width: 960, height: 640 });
  await app.waitUntil(() => app.texts().some((text) => text.includes("4032×3024")), {
    timeout: 20_000,
  });
  const line = app.texts().find((text) => text.includes("4032×3024")) ?? "";
  expect(line).toBe("2026-08-28 23:37 · 4032×3024");
  const narrow = app.layout("id:exif-line");
  const zoom = app.layout("id:zoom-stepper");
  expect(narrow).not.toBeNull();
  expect(zoom).not.toBeNull();
  expect(narrow!.x + narrow!.width).toBeLessThanOrEqual(zoom!.x);

  // The line is as wide as its own text: the same width it gets with room to spare.
  await app.setViewport(VIEWPORT.width, VIEWPORT.height);
  await app.clock!.runFor(300);
  const wide = app.layout("id:exif-line");
  expect(wide).not.toBeNull();
  expect(narrow!.width).toBeGreaterThanOrEqual(wide!.width - 1);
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
