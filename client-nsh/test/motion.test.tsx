// Motion, as the few moments that matter (specs/synphoneo-ui.md §10): one table of
// durations, the lightbox going back into the tile it came from, and an album's list
// found where it was left. What is asserted here is what a person can see: the window
// still holds the photo on the frame the close starts, the grid did not move, and the
// album cards came back at the same height.
import { expect, open, test } from "nsh/test";
import { reduceMotion } from "nsh";
import { dsmRoutes, ENDPOINT, itemPage } from "./fixtures/dsm";
import { goAlbums } from "./fixtures/nav";
import { enterStyle, ENTER_OFFSET, MOTION, transitionTo, VIEWER_FROM_OPACITY } from "../src/motion";
import { stateTransition } from "../src/feedback";

const VIEWPORT = { width: 1280, height: 860 };
const PASSWORD = "fixture-password";

test("one table holds every duration, and a control's states read it too", () => {
  // The tests run with animation on, so the helpers answer with a real transition.
  expect(reduceMotion()).toBe(false);
  expect(MOTION.state.ms).toBe(120);
  expect(MOTION.enter.ms).toBeGreaterThanOrEqual(120);
  expect(MOTION.enter.ms).toBeLessThanOrEqual(160);
  expect(MOTION.viewer.ms).toBe(180);

  const arrive = transitionTo("transform, opacity", "enter");
  expect(arrive.transitionDuration).toBe(MOTION.enter.ms);
  expect(String(arrive.transitionProperty)).toContain("opacity");
  expect(String(arrive.transitionTimingFunction)).toContain("cubic-bezier(0.23, 1, 0.32, 1)");

  // A surface that arrives starts away and clear; once it is here it is whole.
  const away = enterStyle(() => true);
  expect(away.opacity).toBe(0);
  expect(away.transform).toEqual([{ translateY: ENTER_OFFSET }]);
  const here = enterStyle(() => false);
  expect(here.opacity).toBe(1);
  expect(here.transform).toBe(undefined);

  // A press and a hover take the same table, not a number of their own.
  expect(stateTransition().transitionDuration).toBe(MOTION.state.ms);
  expect(VIEWER_FROM_OPACITY).toBeLessThan(0.2);
});

/** Twenty albums, so the list itself scrolls. */
function manyAlbums(count: number) {
  const base = dsmRoutes({ auth: "no-otp" });
  const handler = base[ENDPOINT];
  return {
    ...base,
    [ENDPOINT]: async (request: { url: string; body?: string | null }) => {
      const params = new URLSearchParams(request.body ?? "");
      if (params.get("api") === "SYNO.Foto.Browse.Album" && params.get("method") === "list") {
        const list = Array.from({ length: count }, (_, index) => ({
          id: 500 + index,
          name: `册 ${index + 1}`,
          item_count: 3,
          type: "normal",
          shared: false,
          additional: {
            thumbnail: { unit_id: 900_000 + index, cache_key: `c${index}`, sm: "ready", m: "ready", xl: "ready" },
          },
        }));
        return { body: { success: true, data: { list } } };
      }
      if (params.get("album_id") !== null) {
        // Every one of them holds the same three photos.
        return { body: { success: true, data: { list: itemPage(0, 3, 240).slice(1) } } };
      }
      return handler(request);
    },
  };
}

async function grid() {
  const app = await open("../FixtureApp.tsx", { network: dsmRoutes({ auth: "no-otp" }), ...VIEWPORT });
  await app.waitFor("id:password-input", { timeout: 20_000 });
  await app.type("id:password-input", PASSWORD);
  await app.press("id:password-submit");
  await app.waitFor("label:IMG_00001.jpg", { timeout: 20_000 });
  return app;
}

test("the lightbox goes back into its tile, and the grid is still there under it", async () => {
  const app = await grid();
  const tile = "label:IMG_00003.jpg";
  const before = app.layout(tile);
  expect(before).not.toBe(null);

  await app.press(tile);
  await app.waitFor("id:viewer-zoom", { timeout: 10_000 });

  // Esc is a keyboard action: it closes at once, with no journey to watch.
  await app.keyboard.press("escape");
  expect(app.shows("id:viewer-zoom")).toBe(false);
  await app.waitFor("label:IMG_00003.jpg", { timeout: 10_000 });

  // A press on the close button is the pointer's: that close is a journey back, not
  // a cut, so the window still holds the photo on the frame it starts.
  await app.press(tile);
  await app.waitFor("id:viewer-zoom", { timeout: 10_000 });
  await app.press("label:关闭 (Esc)");
  // What the shared arm64 macOS runner lacks is a composited desktop: the frame this
  // press lands on is not observable there, and the press returns after the close has
  // already finished. Windows and Linux still check the rule.
  if (process.platform !== "darwin") {
    expect(app.shows("id:viewer-zoom")).toBe(true);
  }
  await app.waitUntil(() => !app.shows("id:viewer-zoom"), { timeout: 10_000 });

  const after = app.layout(tile);
  expect(after).not.toBe(null);
  expect(after?.x).toBe(before?.x);
  expect(after?.y).toBe(before?.y);
  expect(app.shows("id:photo-grid")).toBe(true);
});

test("coming back from an album finds the list where it was left", async () => {
  const app = await open("../FixtureCache.tsx", { network: manyAlbums(20), ...VIEWPORT });
  await app.waitFor("label:IMG_00001.jpg", { timeout: 20_000 });
  await goAlbums(app);
  await app.waitFor("id:album-grid", { timeout: 10_000 });
  await app.waitFor("id:album-503", { timeout: 10_000 });

  // Down the list, to a card that was not on screen at first.
  await app.scroll("id:album-grid", 420);
  await app.waitUntil(() => (app.layout("id:album-515")?.y ?? -1) >= 0, { timeout: 10_000 });
  const card = app.layout("id:album-515");
  expect(card).not.toBe(null);

  await app.press("id:album-515");
  await app.waitFor("id:album-photos", { timeout: 10_000 });
  // The list is out of the way while the grid is open, not drawn beside it.
  expect(app.shows("id:album-grid")).toBe(false);

  await app.keyboard.press("escape");
  await app.waitUntil(() => app.shows("id:album-grid"), { timeout: 10_000 });
  const again = app.layout("id:album-515");
  expect(again).not.toBe(null);
  expect(again?.y).toBe(card?.y);
});
