// 相册里的瓦片：点哪张，灯箱就开哪张。
//
// The bug this covers (2026-12-08): the album grid handed the tile's position to
// the lightbox, and a signal reset — "a closed lightbox leaves the album scope" —
// ran on the same set, so the scope was back to `timeline` before the lightbox
// read it. The lightbox then showed the timeline's photo at that position: the
// album's 5th tile (IMG_00195.jpg, unit 900194) opened IMG_00005.jpg (unit
// 900004). An album's list is its own, so one position means two photos; the
// album now opens by `unit_id`.
//
// The stub below lists the album in the reverse of the library's order, which is
// what makes a wrong scope visible: the same position holds another photo.
import { expect, open, test, type App } from "nsh/test";
import compact from "./fixtures/timeline-buckets-compact.json";
import { ALBUMS, dsmRoutes, ENDPOINT, itemPage, thumbRequests } from "./fixtures/dsm";
import { goAlbums, openFilter, viewerSpoken } from "./fixtures/nav";

/** The big thumbnails the app asked for, as unit ids. */
function xlUnits(app: { requests: () => { url: string }[] }): number[] {
  return thumbRequests(app.requests())
    .filter((url) => url.includes("size=xl"))
    .map((url) => Number(/[?&]id=(\d+)/.exec(url)?.[1] ?? 0));
}

/** The album's photos in the NAS's own order for it, `reversed` or not. Photos only, so a tile is a still. */
function albumRoutes(reversed: boolean) {
  const routes = dsmRoutes({
    auth: "no-otp",
    buckets: compact.months,
    total: compact.total,
    videos: 0,
  });
  const handler = routes[ENDPOINT];
  const album = ALBUMS[0];
  const all = itemPage(0, album.itemCount, compact.total);
  const ordered = reversed ? [...all].reverse() : all;
  return {
    ...routes,
    [ENDPOINT]: async (request: { url: string; body?: string | null }) => {
      const params = new URLSearchParams(request.body ?? "");
      const api = params.get("api");
      const method = params.get("method");
      if (api === "SYNO.Foto.Browse.Item" && params.get("album_id") === String(album.id) && method === "list") {
        const offset = Number(params.get("offset") ?? 0);
        const limit = Number(params.get("limit") ?? 120);
        return { body: { success: true, data: { list: ordered.slice(offset, offset + limit) } } };
      }
      return handler(request);
    },
  };
}

/** `FixtureCache` starts signed in, with the thumbnail cache in front of the grid. */
async function signIn(network: ReturnType<typeof albumRoutes>) {
  const app = await open("../FixtureCache.tsx", { clock: {}, network, width: 1600, height: 1000 });
  await app.waitFor("label:IMG_00001.jpg", { timeout: 30_000 });
  return app;
}

async function openAlbum(reversed = true) {
  const app = await signIn(albumRoutes(reversed));
  await goAlbums(app);
  await app.waitFor(`id:album-${ALBUMS[0].id}`, { timeout: 10_000 });
  await app.press(`id:album-${ALBUMS[0].id}`);
  await app.waitFor("id:album-photos", { timeout: 10_000 });
  await app.waitUntil(() => app.shows("label:VID_00199.mp4"), { timeout: 20_000 });
  return app;
}

/** Waits for the lightbox to name this photo, and checks the photo it fetched. */
async function expectViewer(app: App, line: string, unitId: number) {
  await app.waitUntil(() => viewerSpoken(app).includes(line), { timeout: 20_000 });
  expect(xlUnits(app)).toContain(unitId);
}

test("first, fifth and last tile of an album each open their own photo", async () => {
  const app = await openAlbum();

  // The album's own order: VID_00199 is its newest, IMG_00001 its oldest. (The
  // fixture's 199th photo is a video, so the first tile is one; its label is the
  // proof either way — the timeline's first tile is IMG_00001.jpg.)
  await app.press("label:VID_00199.mp4");
  await expectViewer(app, "1 / 120 · VID_00199.mp4", 900_198);
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:viewer-label"), { timeout: 10_000 });

  // The fifth tile: the position the timeline would fill with IMG_00005.jpg.
  await app.press("label:IMG_00195.jpg");
  await expectViewer(app, "5 / 120 · IMG_00195.jpg", 900_194);
  expect(app.texts().some((text) => text.includes("IMG_00005.jpg"))).toBe(false);
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:viewer-label"), { timeout: 10_000 });

  // The last photo of the album, which only arrives with its second page.
  await app.scroll("id:album-photos", 3000);
  await app.scroll("id:album-photos", 3000);
  await app.waitUntil(() => app.shows("label:IMG_00001.jpg"), { timeout: 20_000 });
  await app.press("label:IMG_00001.jpg");
  await expectViewer(app, "199 / 199 · IMG_00001.jpg", 900_000);
});

test("a tile of the second page opens itself, and → keeps going in the album", async () => {
  const app = await openAlbum();

  // The first page has 120 tiles; scrolling brings the 79 after them.
  await app.scroll("id:album-photos", 3000);
  await app.scroll("id:album-photos", 3000);
  await app.waitUntil(() => app.shows("label:IMG_00010.jpg"), { timeout: 20_000 });

  // IMG_00010 sits at 190 of 199 — on the second page, not in the timeline's 120.
  await app.press("label:IMG_00010.jpg");
  await expectViewer(app, "190 / 199 · IMG_00010.jpg", 900_009);

  // → goes on to the next photo of the album, and stays inside the album's 199.
  await app.keyboard.press("right");
  await expectViewer(app, "191 / 199 · IMG_00009.jpg", 900_008);
  expect(app.texts().some((text) => text.includes("/ 120 ·"))).toBe(false);
  // A hosted runner needs longer than the default 30 s to reach the second page.
}, 120_000);

test("a filtered grid opens the tile that was pressed too", async () => {
  const app = await signIn(albumRoutes(false));

  // Camera 180 holds every 4th photo: its fifth tile is the library's IMG_00017.
  await openFilter(app, "camera");
  await app.press("id:camera-option-180");
  await app.waitUntil(() => app.texts().includes("60 / 60 张"), { timeout: 20_000 });

  await app.press("label:IMG_00017.jpg");
  await app.waitFor("id:viewer-label", { timeout: 10_000 });
  expect(viewerSpoken(app)).toContain("IMG_00017.jpg");
  expect(viewerSpoken(app)).not.toContain("IMG_00005.jpg");
});

test("the same photo in the timeline still opens itself", async () => {
  const app = await signIn(albumRoutes(false));

  // The timeline's own fifth photo, which the album's fifth tile used to open.
  await app.press("label:IMG_00005.jpg");
  await expectViewer(app, "5 / 120 · IMG_00005.jpg", 900_004);
});
