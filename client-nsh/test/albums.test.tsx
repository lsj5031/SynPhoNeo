// 相册: the list, the grid inside one, and the lightbox that steps through it.
//
// Probed 2026-12-08 (docs/api-probe.md §14): `Browse.Item list` with `album_id` as a
// SCALAR answers the album's photos, and `count` answers exactly its `item_count`
// (199 of 87,733). The array spelling this client used to send (`album_id=[8]`) is
// accepted and silently ignored — it answers the whole library, which is what an
// earlier round (and D31) mistook for "this DSM cannot list an album".
import { expect, open, test } from "nsh/test";
import compact from "./fixtures/timeline-buckets-compact.json";
import { ALBUMS, dsmRoutes, ENDPOINT, paramOf, type StubOptions } from "./fixtures/dsm";
import { goAlbums, goTimeline, viewerSpoken } from "./fixtures/nav";

async function signIn(
  options: StubOptions = { auth: "no-otp", buckets: compact.months, total: compact.total },
) {
  const app = await open("../FixtureApp.tsx", { clock: {},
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
  await app.waitUntil(() => viewerSpoken(app).includes("IMG_00001.jpg"), { timeout: 10_000 });
  expect(viewerSpoken(app)).toMatch(/^1 \/ \d+ · IMG_00001\.jpg$/);
  expect(viewerSpoken(app)).not.toContain("20,000");

  await app.keyboard.press("right");
  await app.waitUntil(() => viewerSpoken(app).includes("IMG_00002.jpg"), { timeout: 10_000 });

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
      const response = await handler(request);
      if (params.get("api") === "SYNO.Foto.Browse.Item" && album !== "" && params.get("method") === "list") {
        return { ...response, delay: ms };
      }
      return response;
    },
  };
}

// An entrance never lands on an empty surface (docs/motion/README.md): the album's
// grid is placed on the frame its page is in, with the photos, and the card says the
// page is being read until then. Recorded, the arrival used to start at 141 ms and its
// content at 235 ms, and `progress` went backwards in between.
test("an album's grid is placed with its photos, not before them", async () => {
  const app = await open("../FixtureApp.tsx", { clock: {},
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

/** The album that will not open without a passphrase, and the conditional one. */
const LOCKED = ALBUMS.find((album) => album.passphrase !== undefined)!;
const CONDITIONAL = ALBUMS.find((album) => album.conditional === true)!;

test("a shared album says so in the list", async () => {
  const app = await signIn();

  await goAlbums(app);
  await app.waitFor("id:album-grid", { timeout: 10_000 });

  // The mark is the NAS's own `shared` field, on the card where the album is chosen.
  await app.waitFor(`id:album-shared-${ALBUMS[0].id}`, { timeout: 10_000 });
  expect(app.texts()).toContain("共享");
  // An album nobody shared carries no mark.
  expect(app.shows(`id:album-shared-${ALBUMS[2].id}`)).toBe(false);
});

test("a shared album asks for its passphrase, and a wrong one keeps the field", async () => {
  const app = await signIn();

  await goAlbums(app);
  await app.waitFor(`id:album-${LOCKED.id}`, { timeout: 10_000 });
  await app.press(`id:album-${LOCKED.id}`);

  // The field is in the album's own surface: no dialog, no second screen.
  await app.waitFor("id:album-passphrase-input", { timeout: 10_000 });
  expect(app.shows("id:album-photos")).toBe(false);

  await app.type("id:album-passphrase-input", "not-the-passphrase");
  await app.press("id:album-passphrase-open");

  await app.waitFor("id:album-passphrase-error", { timeout: 10_000 });
  expect(app.texts()).toContain("口令不对，再试一次");
  // The panel is still up and the text is still in the field, ready for one fix.
  expect(app.shows("id:album-passphrase-input")).toBe(true);
  expect(app.value("id:album-passphrase-input")).toBe("not-the-passphrase");
  expect(app.shows("id:tile")).toBe(false);
});

test("the right passphrase opens the album, and is not asked again this session", async () => {
  const app = await signIn();

  await goAlbums(app);
  await app.waitFor(`id:album-${LOCKED.id}`, { timeout: 10_000 });
  await app.press(`id:album-${LOCKED.id}`);
  await app.waitFor("id:album-passphrase-input", { timeout: 10_000 });

  await app.type("id:album-passphrase-input", LOCKED.passphrase!);
  await app.press("id:album-passphrase-open");

  // The same grid as any other album, with the album's own count.
  await app.waitFor("id:album-photos", { timeout: 10_000 });
  await app.waitUntil(() => app.shows("id:tile"), { timeout: 15_000 });
  expect(app.texts()).toContain(`${LOCKED.itemCount} 张`);
  // It went as `passphrase=`, never as `album_id` (the NAS refuses both at once).
  expect(paramOf(app.requests(), "SYNO.Foto.Browse.Item", "passphrase")).toBe(LOCKED.passphrase);

  // Back to the list and in again: this session already knows it.
  await app.keyboard.press("escape");
  await app.waitFor(`id:album-${LOCKED.id}`, { timeout: 10_000 });
  await app.press(`id:album-${LOCKED.id}`);
  await app.waitFor("id:album-photos", { timeout: 10_000 });
  expect(app.shows("id:album-passphrase-input")).toBe(false);
});

test("a conditional album opens on the same grid", async () => {
  const app = await signIn();

  await goAlbums(app);
  await app.waitFor(`id:album-${CONDITIONAL.id}`, { timeout: 10_000 });
  await app.press(`id:album-${CONDITIONAL.id}`);

  await app.waitFor("id:album-photos", { timeout: 10_000 });
  await app.waitUntil(() => app.shows("id:tile"), { timeout: 15_000 });
  expect(app.texts()).toContain(`${CONDITIONAL.itemCount} 张`);
  // Months and the year axis are the album grid's, not a second set of screens.
  expect(app.texts()).not.toContain("网页版");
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

  // Far enough to be at the end whatever the tile size: a scroll past the content is
  // clamped there, and the last row is what asks for the next page.
  await app.scroll("id:album-photos", 4000);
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

test("an empty album list has one refresh action, in the toolbar", async () => {
  const app = await signIn({ ...big(0) });

  await goAlbums(app);
  await app.waitFor("id:album-empty", { timeout: 20_000 });
  expect(app.shows("id:albums-refresh")).toBe(true);
  expect(app.texts().filter((text) => text === "刷新").length).toBe(1);
  expect(app.shows("id:album-refresh")).toBe(false);
});

test("an album whose list is not readable says so plainly and shows no stale count", async () => {
  const base = dsmRoutes({ auth: "no-otp", buckets: compact.months, total: compact.total });
  const handler = base[ENDPOINT];
  const network = {
    ...base,
    [ENDPOINT]: async (request: { url: string; body?: string | null }) => {
      const params = new URLSearchParams(request.body ?? "");
      if (
        params.get("api") === "SYNO.Foto.Browse.Item" &&
        params.get("method") === "list" &&
        params.get("album_id") === String(ALBUMS[0].id)
      ) {
        return { body: { success: true, data: { list: "bad" } } };
      }
      return handler(request);
    },
  };
  const app = await open("../FixtureApp.tsx", { clock: {}, network, width: 1600, height: 1000 });
  await app.waitFor("id:password-input", { timeout: 20_000 });
  await app.type("id:password-input", "fixture-password");
  await app.press("id:password-submit");
  await app.waitFor("label:IMG_00001.jpg", { timeout: 20_000 });

  await goAlbums(app);
  await app.waitFor(`id:album-${ALBUMS[0].id}`, { timeout: 10_000 });
  await app.press(`id:album-${ALBUMS[0].id}`);
  await app.waitFor("id:album-photos-error", { timeout: 20_000 });

  // Plain words, and the toolbar count is cleared rather than keeping the NAS count.
  expect(app.texts()).toContain("相册的内容读不出来，请重试。");
  expect(app.texts().some((text) => text.includes("格式不对") || text.includes("NAS 返回"))).toBe(false);
  expect(app.shows("id:count-label")).toBe(false);
  expect(app.texts().some((text) => text.includes("已载入"))).toBe(false);
});

test("a page that fails after the first keeps the albums already read, and the retry finishes", async () => {
  const total = 260;
  const options: StubOptions = { ...big(total), albumFailAfterFirstPage: true };
  const app = await signIn(options);

  await goAlbums(app);
  await app.waitFor("id:album-error", { timeout: 20_000 });

  // The page that did arrive is still on screen, and the grid did not go blank.
  expect(app.shows("id:album-1000")).toBe(true);
  expect(app.shows("id:album-empty")).toBe(false);
  expect(app.texts().some((text) => text.includes("相册只读到 200 个"))).toBe(true);

  // The failure sits where the list still is: one press reads the missing pages.
  options.albumFailAfterFirstPage = false;
  await app.press("id:album-retry");
  await app.waitUntil(() => albumNames(app).length === total, { timeout: 30_000 });
  expect(app.shows("id:album-error")).toBe(false);
});
