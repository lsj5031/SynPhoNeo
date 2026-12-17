// A thumbnail that will not load (rule 7): it says so on the tile, at once, instead
// of looking like a wait that never ends. The photo is still the photo — pressing the
// tile opens it, and the lightbox says why it has no picture and offers the original.
import { expect, open, test } from "nsh/test";
import { dsmRoutes, THUMB_ENDPOINT } from "./fixtures/dsm";

const VIEWPORT = { width: 1280, height: 860 };

/** Every thumbnail request fails: 20,067 photos, not one picture. */
function thumblessRoutes() {
  const base = dsmRoutes({ auth: "no-otp" });
  return {
    ...base,
    [THUMB_ENDPOINT]: () => ({ status: 500, body: "thumbnail down" }),
  };
}

async function signIn() {
  const app = await open("../FixtureCache.tsx", { clock: {}, network: thumblessRoutes(), ...VIEWPORT });
  await app.waitUntil(() => app.count("id:tile") > 0, { timeout: 30_000 });
  return app;
}

test("a thumbnail that failed is marked on its tile, not left looking empty", async () => {
  const app = await signIn();

  await app.waitFor("id:tile-broken", { timeout: 20_000 });
  expect(app.count("id:tile-broken")).toBeGreaterThan(0);
  // The grid itself is fine: the tiles are still there to press.
  expect(app.shows("id:photo-grid")).toBe(true);
  expect(app.count("id:tile")).toBeGreaterThan(0);
});

test("the marked tile still opens, and says why it has no picture", async () => {
  const app = await signIn();
  await app.waitFor("id:tile-broken", { timeout: 20_000 });

  await app.press("label:IMG_00001.jpg");
  await app.waitFor("id:viewer-error", { timeout: 20_000 });
  expect(app.texts().some((text) => text.includes("取不到这张图"))).toBe(true);
  expect(app.shows("id:viewer-open-original")).toBe(true);
});
