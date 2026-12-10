// 相册: the list, the grid inside one, and the lightbox that steps through it.
//
// Probed 2026-12-08 (docs/api-probe.md §14): `Browse.Item list` with `album_id` as a
// SCALAR answers the album's photos, and `count` answers exactly its `item_count`
// (199 of 87,733). The array spelling this client used to send (`album_id=[8]`) is
// accepted and silently ignored — it answers the whole library, which is what an
// earlier round (and D31) mistook for "this DSM cannot list an album".
import { expect, open, test } from "nsh/test";
import compact from "./fixtures/timeline-buckets-compact.json";
import { ALBUMS, dsmRoutes, ENDPOINT, paramOf } from "./fixtures/dsm";
import { goAlbums, goTimeline } from "./fixtures/nav";

async function signIn() {
  const app = await open("../FixtureApp.tsx", {
    network: dsmRoutes({ auth: "no-otp", buckets: compact.months, total: compact.total }),
    width: 1600,
    height: 1000,
  });
  await app.waitFor("id:password-input", { timeout: 20_000 });
  await app.type("id:password-input", "fixture-password");
  await app.press("id:password-submit");
  await app.waitFor("label:IMG_00001.jpg", { timeout: 20_000 });
  return app;
}

test("the 相册 view lists every album with its count and its cover", async () => {
  const app = await signIn();

  await goAlbums(app);
  await app.waitFor("id:album-grid", { timeout: 10_000 });

  for (const album of ALBUMS) {
    await app.waitUntil(() => app.texts().includes(album.name), { timeout: 10_000 });
    expect(app.shows(`id:album-cover-${album.id}`)).toBe(true);
    expect(app.shows(`id:album-${album.id}`)).toBe(true);
  }
  // No way out to the NAS's own page: the client draws its own screens.
  expect(app.texts()).not.toContain("网页版");
  // The counts are the NAS's own `item_count`, not something counted here.
  expect(app.texts()).toContain("199 张");
  expect(app.texts()).toContain("779 张");

  // The timeline comes back, and with it the grid.
  await goTimeline(app);
  await app.waitFor("id:photo-grid", { timeout: 10_000 });
  expect(app.shows("id:album-grid")).toBe(false);
});

test("an album opens on its own grid, and a tile opens the lightbox", async () => {
  const app = await signIn();

  await goAlbums(app);
  await app.waitFor(`id:album-${ALBUMS[0].id}`, { timeout: 10_000 });
  await app.press(`id:album-${ALBUMS[0].id}`);

  await app.waitFor("id:album-photos", { timeout: 10_000 });
  await app.waitUntil(() => app.shows("id:tile"), { timeout: 15_000 });

  // The toolbar's path keeps the name and the NAS's count; the photos are its own.
  expect(app.texts()).toContain(`相册 › ${ALBUMS[0].name}`);
  expect(app.texts()).toContain("199 张");
  // The scalar spelling is what the NAS honours (an array would answer the library).
  expect(paramOf(app.requests(), "SYNO.Foto.Browse.Item", "album_id")).toBe("8");

  // The 网页版 button that commit d373f81 removed is not here and cannot come back:
  // the album screen shows the client's own grid, with no entry to the NAS's page.
  expect(app.shows("id:album-web")).toBe(false);
  expect(app.texts()).not.toContain("网页版");

  // A tile opens the same lightbox the timeline uses, with the album's photos
  // behind it: no count from the rest of the library leaks in.
  await app.press("id:tile >> nth=0");
  await app.waitUntil(() => app.texts().some((text) => text.includes("IMG_00001.jpg")), { timeout: 10_000 });
  await app.waitUntil(() => app.texts().some((text) => /^1 \/ \d+ · IMG_00001\.jpg$/.test(text)), {
    timeout: 10_000,
  });
  expect(app.texts().some((text) => text.includes("20,000"))).toBe(false);

  await app.keyboard.press("right");
  await app.waitUntil(() => app.texts().some((text) => text.includes("IMG_00002.jpg")), { timeout: 10_000 });

  // Esc leaves the lightbox on the album's grid, not on the album list.
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.texts().some((text) => text.includes("Esc 退出")));
  expect(app.shows("id:album-photos")).toBe(true);
});

/** The same NAS, but an album's first page takes `ms` to answer. */
function slowAlbum(ms: number) {
  const base = dsmRoutes({ auth: "no-otp", buckets: compact.months, total: compact.total });
  const handler = base[ENDPOINT];
  return {
    ...base,
    [ENDPOINT]: async (request: { url: string; body?: string | null }) => {
      const params = new URLSearchParams(request.body ?? "");
      const album = params.get("album_id") ?? "";
      if (params.get("api") === "SYNO.Foto.Browse.Item" && album !== "" && params.get("method") === "list") {
        await new Promise((done) => setTimeout(done, ms));
      }
      return handler(request);
    },
  };
}

// An entrance never lands on an empty surface (docs/motion/README.md): the album's
// grid is placed on the frame its page is in, with the photos, and the card says the
// page is being read until then. Recorded, the arrival used to start at 141 ms and its
// content at 235 ms, and `progress` went backwards in between.
test("an album's grid is placed with its photos, not before them", async () => {
  const app = await open("../FixtureApp.tsx", {
    network: slowAlbum(400),
    width: 1600,
    height: 1000,
  });
  await app.waitFor("id:password-input", { timeout: 20_000 });
  await app.type("id:password-input", "fixture-password");
  await app.press("id:password-submit");
  await app.waitFor("label:IMG_00001.jpg", { timeout: 20_000 });

  await goAlbums(app);
  await app.waitFor(`id:album-${ALBUMS[0].id}`, { timeout: 10_000 });
  await app.press(`id:album-${ALBUMS[0].id}`);

  // The page is on the wire: the list is still what is on screen, and it says so.
  expect(app.shows("id:album-detail")).toBe(false);
  expect(app.texts()).toContain("正在读…");

  // It arrives whole: on the first frame the grid is on screen, the photos are too.
  await app.waitFor("id:album-detail", { timeout: 10_000 });
  expect(app.shows("id:tile")).toBe(true);
  expect(app.texts()).not.toContain("正在读…");
});

test("scrolling the album grid asks for its next page", async () => {
  const app = await signIn();

  const albumOffsets = () =>
    app
      .requests()
      .filter((request) => (request.body ?? "").includes("SYNO.Foto.Browse.Item"))
      .filter((request) => (request.body ?? "").includes("album_id=8"))
      .filter((request) => (request.body ?? "").includes("method=list"))
      .map((request) => Number(new URLSearchParams(request.body ?? "").get("offset") ?? -1));

  await goAlbums(app);
  await app.waitFor(`id:album-${ALBUMS[0].id}`, { timeout: 10_000 });
  await app.press(`id:album-${ALBUMS[0].id}`);
  await app.waitFor("id:album-photos", { timeout: 10_000 });
  await app.waitUntil(() => albumOffsets().includes(0), { timeout: 15_000 });

  await app.scroll("id:album-photos", 2600);
  await app.waitUntil(() => albumOffsets().includes(120), { timeout: 10_000 });
  expect(albumOffsets()).toEqual([0, 120]);
});
