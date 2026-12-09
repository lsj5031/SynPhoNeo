// 相册: the list, the grid inside one, and the lightbox that steps through it.
//
// Probed 2026-12-08 (docs/api-probe.md §14): `Browse.Item list` with `album_id` as a
// SCALAR answers the album's photos, and `count` answers exactly its `item_count`
// (199 of 87,733). The array spelling this client used to send (`album_id=[8]`) is
// accepted and silently ignored — it answers the whole library, which is what an
// earlier round (and D31) mistook for "this DSM cannot list an album".
import { expect, open, test } from "nsh/test";
import compact from "./fixtures/timeline-buckets-compact.json";
import { ALBUMS, dsmRoutes, paramOf, type StubOptions } from "./fixtures/dsm";
import { goAlbums, goTimeline } from "./fixtures/nav";

async function signIn(
  options: StubOptions = { auth: "no-otp", buckets: compact.months, total: compact.total },
) {
  const app = await open("../FixtureApp.tsx", {
    network: dsmRoutes(options),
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

/** The album names the stub generates for a library bigger than one answer. */
const albumNames = (app: { texts(): string[] }) =>
  app.texts().filter((text) => /^Album \d{3}$/.test(text));

const big = (albumTotal: number): StubOptions => ({
  auth: "no-otp",
  buckets: compact.months,
  total: compact.total,
  albumTotal,
});

test("a library bigger than one answer shows every album", async () => {
  const total = 260;
  const app = await signIn(big(total));

  await goAlbums(app);
  await app.waitFor("id:album-grid", { timeout: 10_000 });

  // Every album the NAS holds reaches the grid: the first answer and the ones after it.
  await app.waitUntil(() => albumNames(app).length === total, { timeout: 30_000 });
  expect(albumNames(app).length).toBe(total);
  expect(app.shows(`id:album-${1000 + total - 1}`)).toBe(true);
  expect(app.shows("id:album-error")).toBe(false);
  expect(app.shows("id:album-empty")).toBe(false);
});

test("a failure on a later page keeps the first albums on screen, and the retry finishes", async () => {
  const total = 260;
  const options: StubOptions = { ...big(total), albumFailAfterFirstPage: true };
  const app = await signIn(options);

  await goAlbums(app);
  await app.waitFor("id:album-error", { timeout: 20_000 });

  // The page that did arrive is still on screen, and the grid did not go blank.
  expect(app.shows("id:album-1000")).toBe(true);
  expect(app.shows("id:album-empty")).toBe(false);

  // The failure sits where the list still is: one press reads the missing pages.
  options.albumFailAfterFirstPage = false;
  await app.press("id:album-retry");
  await app.waitUntil(() => albumNames(app).length === total, { timeout: 30_000 });
  expect(app.shows("id:album-error")).toBe(false);
});
