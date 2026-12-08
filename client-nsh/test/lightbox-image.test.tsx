// The fullscreen viewer draws the photo itself.
//
// The bug this covers: the viewer's source was `ThumbService.url(item, "xl")`, and no
// code ever asked the cache for an `xl` — `url()` answers "" for a size nobody asked
// for — so the <Image> had no source and the area stayed black while the metadata
// around it (1 / 120, the pixel size, 打开原图) was all correct.
import { expect, open, test } from "nsh/test";
import { dsmRoutes, THUMB_ENDPOINT, thumbRequests } from "./fixtures/dsm";

const VIEWPORT = { width: 1280, height: 860 };

/** The big thumbnails the viewer asked the NAS for, as unit ids. */
function xlUnits(app: { requests: () => { url: string }[] }): number[] {
  return thumbRequests(app.requests())
    .filter((url) => url.includes("size=xl"))
    .map((url) => Number(/[?&]id=(\d+)/.exec(url)?.[1] ?? 0));
}

async function openFirstPhoto() {
  const app = await open("../FixtureCache.tsx", {
    network: dsmRoutes({ auth: "no-otp" }),
    ...VIEWPORT,
  });
  await app.waitFor("label:IMG_00001.jpg", { timeout: 30_000 });
  await app.press("label:IMG_00001.jpg");
  await app.waitFor("id:viewer-image", { timeout: 30_000 });
  return app;
}

test("a photo opens on its big thumbnail, not on an empty frame", async () => {
  const app = await openFirstPhoto();

  // The viewer fetched the `xl` size for this photo — the request it never made before.
  expect(xlUnits(app)).toContain(900_000);
  // And it is on screen: no spinner, no error, an image.
  expect(app.shows("id:viewer-loading")).toBe(false);
  expect(app.shows("id:viewer-error")).toBe(false);
  expect(app.texts().some((text) => text.includes("1 / 120 · IMG_00001.jpg"))).toBe(true);
});

test("stepping keeps a picture on screen and prefetches both neighbours", async () => {
  const app = await openFirstPhoto();

  await app.keyboard.press("right");
  await app.waitUntil(() => app.texts().some((text) => text.includes("2 / 120 · IMG_00002.jpg")), {
    timeout: 20_000,
  });
  // The photo that was opened second, and the one on its right, are both fetched
  // ahead of time: the step itself shows a picture, never black.
  await app.waitUntil(() => xlUnits(app).includes(900_002), { timeout: 20_000 });
  expect(app.shows("id:viewer-image")).toBe(true);
  expect(app.shows("id:viewer-error")).toBe(false);
});

test("ten photos in a row: every one of them draws", async () => {
  const app = await openFirstPhoto();

  for (let step = 1; step < 10; step++) {
    await app.keyboard.press("right");
    await app.waitUntil(() => app.texts().some((text) => text.includes(`${step + 1} / 120 ·`)), {
      timeout: 20_000,
    });
    // The fixture's seventh item is a video: it opens in the player, not as a still.
    const video = app.texts().some((text) => text.includes("· VID_"));
    expect(video ? app.shows("id:video-player") : app.shows("id:viewer-image")).toBe(true);
    expect(app.shows("id:viewer-error")).toBe(false);
  }
});

test("when the big thumbnail will not come, the grid's tile stands in", async () => {
  // The NAS refuses every `xl` (a photo whose big thumbnail it has not made yet):
  // the viewer must still draw something — the `m` tile — and say it is sharpening.
  const routes = dsmRoutes({ auth: "no-otp" });
  const thumbs = routes[THUMB_ENDPOINT];
  const network = {
    ...routes,
    [THUMB_ENDPOINT]: (request: { url: string }) =>
      request.url.includes("size=xl") ? { status: 404, body: "no xl" } : thumbs(request),
  };

  const app = await open("../FixtureCache.tsx", { network, ...VIEWPORT });
  await app.waitFor("label:IMG_00001.jpg", { timeout: 30_000 });
  await app.press("label:IMG_00001.jpg");

  await app.waitFor("id:viewer-image", { timeout: 30_000 });
  await app.waitUntil(() => app.shows("id:viewer-sharpening"), { timeout: 20_000 });
  expect(app.shows("id:viewer-error")).toBe(false);
});
