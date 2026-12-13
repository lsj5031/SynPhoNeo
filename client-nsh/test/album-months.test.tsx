// An album draws the months and the year axis the library has (specs §9.3).
//
// The stub album below holds three months over two years, and its oldest month only
// arrives with the second page — so a month jump has to read forward, because an
// album takes no filter the NAS honours (docs/api-probe.md §14, §15).
import { expect, open, test, type App } from "nsh/test";
import compact from "./fixtures/timeline-buckets-compact.json";
import { ALBUMS, dsmRoutes, ENDPOINT } from "./fixtures/dsm";
import { goAlbums } from "./fixtures/nav";
import { buildRows, sectionsOfItems, yearSpans } from "../src/timeline";

const ALBUM = { id: 42, name: "几年", itemCount: 130 };

/** A taken time at noon, local, so a month boundary is never a time-zone question. */
function at(year: number, month: number, day: number): number {
  return Math.floor(new Date(year, month - 1, day, 12).getTime() / 1000);
}

/** 60 in 2024-06, 60 in 2024-05, 10 in 2023-03: the old month sits on page 2. */
const TIMES = [
  ...Array.from({ length: 60 }, (_, i) => at(2024, 6, 1 + (i % 28))),
  ...Array.from({ length: 60 }, (_, i) => at(2024, 5, 1 + (i % 28))),
  ...Array.from({ length: 10 }, (_, i) => at(2023, 3, 1 + i)),
];

/** One Browse.Item row, in the shape the NAS sends (docs/api-probe.md §14.4). */
function photo(index: number, time: number) {
  const unit = 700_000 + index;
  return {
    id: 600_000 + index,
    filename: `IMG_${String(index + 1).padStart(5, "0")}.jpg`,
    type: "photo",
    time,
    folder_id: 101,
    additional: {
      resolution: { width: 4000, height: 3000 },
      thumbnail: { unit_id: unit, cache_key: `${unit}_${time}`, sm: "ready", m: "ready", xl: "ready", orientation: 1 },
    },
  };
}

const PHOTOS = TIMES.map((time, index) => photo(index, time));

/** The fixture NAS, with this one album in place of the stub's own three. */
function albumRoutes() {
  const routes = dsmRoutes({ auth: "no-otp", buckets: compact.months, total: compact.total });
  const handler = routes[ENDPOINT];
  return {
    ...routes,
    [ENDPOINT]: async (request: { url: string; body?: string | null }) => {
      const params = new URLSearchParams(request.body ?? "");
      const api = params.get("api");
      const method = params.get("method");
      if (api === "SYNO.Foto.Browse.Album" && method === "list") {
        return {
          body: {
            success: true,
            data: {
              list: [
                {
                  id: ALBUM.id,
                  name: ALBUM.name,
                  item_count: ALBUM.itemCount,
                  type: "normal",
                  shared: false,
                  additional: {
                    thumbnail: { unit_id: 700_000, cache_key: "cover", sm: "ready", m: "ready", xl: "ready" },
                  },
                },
              ],
            },
          },
        };
      }
      if (api === "SYNO.Foto.Browse.Item" && params.get("album_id") === String(ALBUM.id)) {
        if (method === "count" || method === "count_with_filter") {
          return { body: { success: true, data: { count: ALBUM.itemCount } } };
        }
        if (method === "list" || method === "list_with_filter") {
          const offset = Number(params.get("offset") ?? 0);
          const limit = Number(params.get("limit") ?? 120);
          return { body: { success: true, data: { list: PHOTOS.slice(offset, offset + limit) } } };
        }
      }
      return handler(request);
    },
  };
}

/** `FixtureCache` starts signed in, with the thumbnail cache in front of the grid. */
async function openAlbum() {
  // The axis opens on hover: a desktop host is what has a pointer.
  const app = await open("../FixtureCache.tsx", { network: albumRoutes(), width: 1400, height: 900, platform: "windows" });
  await app.waitFor("label:IMG_00001.jpg", { timeout: 30_000 });
  await goAlbums(app);
  await app.waitFor(`id:album-${ALBUM.id}`, { timeout: 10_000 });
  await app.press(`id:album-${ALBUM.id}`);
  await app.waitFor("id:album-photos", { timeout: 10_000 });
  await app.waitUntil(() => app.shows("id:album-sticky-month"), { timeout: 20_000 });
  return app;
}

/**
 * Scrolls the album down until `done` holds. The steps grow, so the helper reaches
 * the bottom whether `scroll` moves by a distance or to an offset.
 */
async function scrollAlbumUntil(app: App, done: () => boolean, steps = 20) {
  for (let step = 1; step <= steps; step++) {
    if (done()) return;
    try {
      await app.scroll("id:album-photos", step * 500);
    } catch {
      // The grid is at its end. A page landing there makes it longer, so give the
      // next pass a moment instead of stopping at the old end.
      await new Promise((resolve) => setTimeout(resolve, 60));
    }
  }
}

/** The offsets the album's own list was asked for, page by page. */
function albumOffsets(app: { requests: () => { body?: string | null }[] }): number[] {
  return app
    .requests()
    .filter((request) => (request.body ?? "").includes("SYNO.Foto.Browse.Item"))
    .filter((request) => (request.body ?? "").includes(`album_id=${ALBUM.id}`))
    .filter((request) => (request.body ?? "").includes("method=list"))
    .map((request) => Number(new URLSearchParams(request.body ?? "").get("offset") ?? -1));
}

test("album photos group into their months, in the album's own order", () => {
  const sections = sectionsOfItems(PHOTOS.map((row) => ({ takenAt: row.time })));

  // One section where the month changes, with the album's own item offsets.
  expect(sections.map((section) => [section.key, section.count, section.offset])).toEqual([
    ["2024-6", 60, 0],
    ["2024-5", 60, 60],
    ["2023-3", 10, 120],
  ]);
  expect(sections.map((section) => section.label)).toEqual(["2024 年 6 月", "2024 年 5 月", "2023 年 3 月"]);

  // A header row before each month's first photo row, and never anywhere else.
  const rows = buildRows(sections, 10);
  expect(rows.map((row) => row.kind)).toEqual([
    "header",
    ...Array.from({ length: 6 }, () => "photos"),
    "header",
    ...Array.from({ length: 6 }, () => "photos"),
    "header",
    "photos",
  ]);

  // The axis gives each year its share of the album's photos: 120 to 2024, 10 to 2023.
  expect(yearSpans(sections, rows).map((span) => [span.year, span.count])).toEqual([
    [2024, 120],
    [2023, 10],
  ]);
});

test("an undated photo keeps its place, in its own section", () => {
  const sections = sectionsOfItems([{ takenAt: at(2024, 6, 2) }, { takenAt: 0 }, { takenAt: at(2024, 6, 3) }]);

  // The sections follow the album: the unknown one is where its photo is, not last.
  expect(sections.map((section) => [section.key, section.count, section.offset])).toEqual([
    ["2024-6", 1, 0],
    ["unknown", 1, 1],
    ["2024-6", 1, 2],
  ]);
});

test("an album shows its months, keeps one on top, and its axis jumps", async () => {
  const app = await openAlbum();

  // Two months on the first page, a header for each; the newest is on top.
  await app.waitUntil(() => app.count("id:album-header-1") === 1, { timeout: 20_000 });
  expect(app.count("id:album-header-0")).toBe(1);
  expect(app.count("id:album-header-2")).toBe(0);
  expect(app.texts()).toContain("2024 年 6 月");
  // The axis follows the pages: 2023 is not read yet, so it is not offered yet.
  expect(app.shows("id:album-axis-2023")).toBe(false);

  // Scrolling into the next month moves the sticky bar with it.
  await scrollAlbumUntil(app, () => !app.texts().includes("2024 年 6 月"), 8);
  expect(app.texts()).toContain("2024 年 5 月");

  // A typed month that only page 2 holds: the album is read forward to it.
  await app.type("id:month-jump", "2023-03");
  await app.submit("id:month-jump");
  await app.waitUntil(() => app.texts().includes("2023 年 3 月"), { timeout: 20_000 });
  expect(app.shows("id:album-sticky-month")).toBe(true);
  expect(albumOffsets(app)).toContain(120);
  expect(app.count("id:album-header-2")).toBe(1);
  // At rest the axis shows the current year: the pointer opens the years.
  await app.hover("id:album-axis");
  expect(app.shows("id:album-axis-2023")).toBe(true);

  // A photo opens from where it sits, and closing it leaves the grid where it was:
  // the first tile of 2023 年 3 月, at the top of the grid after the jump.
  await app.press("label:IMG_00121.jpg");
  await app.waitUntil(() => app.shows("id:viewer-label"), { timeout: 15_000 });
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:viewer-label"), { timeout: 10_000 });
  expect(app.texts()).toContain("2023 年 3 月");

  // The year axis is the album's own, and a press on a year goes to its first photo.
  await app.hover("id:album-axis");
  expect(app.shows("id:album-axis-2023")).toBe(true);
  await app.press("id:album-axis-2024");
  await app.waitUntil(() => app.texts().includes("2024 年 6 月"), { timeout: 10_000 });
});

test("the axis keeps its width: opening it moves nothing beside it", async () => {
  const app = await openAlbum();
  await app.waitUntil(() => app.count("id:tile") > 0, { timeout: 20_000 });

  // Folded, the column still holds its 56 points: the grid never has them to give back.
  const axis = app.layout("id:album-axis");
  const grid = app.layout("id:album-photos");
  const tile = app.layout("label:IMG_00001.jpg");
  expect(axis?.width).toBe(56);
  expect(app.shows("id:album-axis-2024")).toBe(false);

  // The pointer anywhere in the grid opens it, not only over the rail.
  await app.hover("id:album-header-0");
  await app.waitUntil(() => app.shows("id:album-axis-2024"), { timeout: 5_000 });

  // The years take the room the line had: no photo and no column moves by a point.
  expect(app.layout("id:album-axis")?.width).toBe(56);
  expect(app.layout("id:album-photos")?.x).toBe(grid?.x);
  expect(app.layout("id:album-photos")?.width).toBe(grid?.width);
  expect(app.layout("label:IMG_00001.jpg")?.x).toBe(tile?.x);
  expect(app.layout("label:IMG_00001.jpg")?.y).toBe(tile?.y);
});

test("the album still pages to its own end", async () => {
  const app = await openAlbum();

  await scrollAlbumUntil(app, () => albumOffsets(app).includes(120));
  await app.waitUntil(() => albumOffsets(app).includes(120), { timeout: 20_000 });
  expect(albumOffsets(app)).toContain(120);
  // The page arrives under the grid, so scrolling on reaches its last row.
  await scrollAlbumUntil(app, () => app.shows("label:IMG_00130.jpg"));
  expect(app.shows("label:IMG_00130.jpg")).toBe(true);
  expect(app.texts()).toContain("130 张");
});

// The album's name and count still come from the NAS's own row, not from the pages.
test("the toolbar path names the album and its count", async () => {
  const app = await openAlbum();
  expect(app.texts()).toContain(`相册 › ${ALBUM.name}`);
  expect(app.texts()).toContain("130 张");
});
