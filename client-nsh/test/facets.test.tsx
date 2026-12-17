// The camera, lens and type filters as a user meets them: options with counts
// from the NAS's facets, the lens list narrowed by the chosen camera, and every
// condition visible as a chip that clears only itself. The fixture's numbers are
// hand-checkable (test/fixtures/dsm.ts): of 240 items, 60 came from camera 180
// (all lens 89), 40 from camera 181 (lens 90, of which 20 are videos), 20 videos.
import { expect, open, test } from "nsh/test";
import compact from "./fixtures/timeline-buckets-compact.json";
import { dsmRoutes } from "./fixtures/dsm";
import { openFilter } from "./fixtures/nav";

const VIEWPORT = { width: 2200, height: 1300 };
const PASSWORD = "fixture-password";

async function signIn(options: Parameters<typeof dsmRoutes>[0] = {}) {
  const app = await open("../FixtureApp.tsx", {
    network: dsmRoutes({ auth: "no-otp", buckets: compact.months, total: compact.total, ...options }),
    ...VIEWPORT,
  });
  await app.waitFor("id:password-input", { timeout: 20_000 });
  await app.type("id:password-input", PASSWORD);
  await app.press("id:password-submit");
  await app.waitFor("label:IMG_00001.jpg", { timeout: 20_000 });
  return app;
}

function bodies(app: { requests: () => { body?: string | null }[] }, method: string): URLSearchParams[] {
  return app
    .requests()
    .filter((request) => (request.body ?? "").includes(method))
    .map((request) => new URLSearchParams(request.body ?? ""));
}

test("each option is labelled with the number of photos it holds", async () => {
  const app = await signIn();

  await openFilter(app, "camera");
  await app.waitFor("id:camera-panel", { timeout: 10_000 });
  await app.waitUntil(() => app.texts().includes("Canon EOS R6 · 60"), { timeout: 10_000 });
  expect(app.texts()).toContain("X-T5 · 40");
  // An option with no photos folds away once its count is known.
  expect(app.texts()).not.toContain("Pixel 5 · 0");

  await openFilter(app, "type");
  await app.waitFor("id:type-panel", { timeout: 10_000 });
  await app.waitUntil(() => app.texts().includes("照片 · 220"), { timeout: 10_000 });
  expect(app.texts()).toContain("视频 · 20");

  // A filter used on its own gets exactly the number its option shows.
  await openFilter(app, "camera");
  await app.press("id:camera-option-180");
  await app.waitUntil(() => app.texts().includes("60 / 60 张"), { timeout: 10_000 });
  expect(bodies(app, "list_with_filter")[0]?.get("camera")).toBe(JSON.stringify([180]));

  await app.press("id:chip-camera");
  await app.waitUntil(() => app.texts().some((text) => text === "120 / 240 张" || text === "240 / 240 张"), { timeout: 60_000 });

  await openFilter(app, "type");
  await app.press("id:type-option-1");
  await app.waitUntil(() => app.texts().includes("20 / 20 张"), { timeout: 10_000 });
  expect(bodies(app, "list_with_filter").at(-1)?.get("item_type")).toBe(JSON.stringify([1]));
});

test("choosing a camera narrows the lenses to the one it used", async () => {
  const app = await signIn();

  // On its own the lens list has both lenses.
  await openFilter(app, "lens");
  await app.waitFor("id:lens-option-89", { timeout: 10_000 });
  expect(app.count("id:lens-option-90")).toBe(1);
  expect(app.texts()).toContain("RF 24-70mm · 60");
  expect(app.texts()).toContain("XF 23mm · 40");

  // With camera 180 only its lens is left — the NAS narrows the facet itself.
  await openFilter(app, "camera");
  await app.press("id:camera-option-180");
  await openFilter(app, "lens");
  await app.waitUntil(() => app.count("id:lens-option-90") === 0, { timeout: 10_000 });
  expect(app.count("id:lens-option-89")).toBe(1);
  expect(app.texts()).toContain("RF 24-70mm · 60");

  // And the lens filter alone (with the camera) is that number.
  await app.press("id:lens-option-89");
  await app.waitUntil(() => app.texts().includes("60 / 60 张"), { timeout: 10_000 });
  const last = bodies(app, "list_with_filter").at(-1);
  expect(last?.get("camera")).toBe(JSON.stringify([180]));
  expect(last?.get("lens")).toBe(JSON.stringify([89]));
});

test("camera, lens and type stack, and the total is their intersection", async () => {
  const app = await signIn();

  // camera 181 took 40 items, all of them with lens 90 and all of them photos
  // (the library's videos have no camera): 40 + 40 + photos is still 40.
  await openFilter(app, "camera");
  await app.press("id:camera-option-181");
  await openFilter(app, "lens");
  await app.waitUntil(() => app.count("id:lens-option-90") === 1, { timeout: 10_000 });
  await app.press("id:lens-option-90");
  await openFilter(app, "type");
  await app.press("id:type-option-0");
  await app.waitUntil(() => app.texts().includes("40 / 40 张"), { timeout: 10_000 });

  // A fourth condition with a number of its own: every fifth item carries the tag.
  // Camera 181 is i % 4 == 2 and the tag is i % 5 == 0, so i ≡ 10 (mod 20) → 12
  // items, minus the 4 that are videos (i ≡ 30 mod 60): 8.
  await openFilter(app, "tags");
  await app.waitFor("id:tag-chip-201", { timeout: 10_000 });
  await app.press("id:tag-chip-201");
  await app.waitUntil(() => app.texts().includes("8 / 8 张"), { timeout: 10_000 });

  // All four chips are on the bar, each clearing only itself.
  expect(app.texts()).toContain("相机：X-T5");
  expect(app.texts()).toContain("镜头：XF 23mm");
  expect(app.texts()).toContain("类型：照片");

  await app.press("id:chip-tags");
  await app.waitUntil(() => app.texts().includes("40 / 40 张"), { timeout: 10_000 });
  expect(app.texts()).toContain("相机：X-T5");
  await app.press("id:chip-type");
  await app.waitUntil(() => app.texts().includes("40 / 40 张"), { timeout: 10_000 });
  await app.press("id:chip-lens");
  await app.waitUntil(() => app.texts().includes("40 / 40 张"), { timeout: 10_000 });
  await app.press("id:chip-camera");
  await app.waitUntil(() => app.texts().some((text) => text === "120 / 240 张" || text === "240 / 240 张"), { timeout: 10_000 });
});

test("an impossible combination says so and offers to clear everything", async () => {
  const app = await signIn();

  // A camera never recorded a video in this library.
  await openFilter(app, "camera");
  await app.press("id:camera-option-180");
  // A hosted runner applies the filter slower than a desktop does.
  await app.waitUntil(() => app.texts().includes("60 / 60 张"), { timeout: 60_000 });
  await openFilter(app, "type");
  await app.press("id:type-option-1");
  await app.waitFor("id:empty-hint", { timeout: 60_000 });
  expect(app.texts()).toContain("没有符合条件的照片");
  expect(app.count("id:empty-clear")).toBe(1);

  await app.press("id:empty-clear");
  await app.waitUntil(() => app.texts().some((text) => text === "120 / 240 张" || text === "240 / 240 张"), { timeout: 10_000 });
  expect(app.count("id:filter-chips")).toBe(0);
});

test("a restart comes back to the same camera, lens and type", async () => {
  const app = await open("../FixtureFacetView.tsx", {
    network: dsmRoutes({ auth: "no-otp", buckets: compact.months, total: compact.total }),
    ...VIEWPORT,
  });

  // 60 of the 240 items came from camera 180, all with lens 89, all photos.
  await app.waitFor("id:tile", { timeout: 20_000 });
  await app.waitUntil(() => app.texts().includes("60 / 60 张"), { timeout: 20_000 });

  // The bar names all three, and the lens options were narrowed to that camera's.
  await app.waitUntil(() => app.texts().includes("相机：Canon EOS R6"), { timeout: 10_000 });
  expect(app.texts()).toContain("镜头：RF 24-70mm");
  expect(app.texts()).toContain("类型：照片");
  await openFilter(app, "lens");
  await app.waitFor("id:lens-option-89", { timeout: 10_000 });
  expect(app.count("id:lens-option-90")).toBe(0);
});
