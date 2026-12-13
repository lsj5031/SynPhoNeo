// An album's order is its own, and only a date order has months (specs §9.4).
//
// The stub album below holds six photos whose file-name order is the reverse of
// their date order, so a wrong order is a visible one: the first tile opens a
// different photo. The library keeps its own order whatever an album picks.
import { expect, open, test, type App } from "nsh/test";
import { dsmRoutes, ENDPOINT } from "./fixtures/dsm";
import { goAlbums, goTimeline } from "./fixtures/nav";

const ALBUM = { id: 77, name: "两种顺序", itemCount: 6 };

/** Newest first: IMG_F is the newest and the last by name. */
const NAMES = ["IMG_F.JPG", "IMG_E.JPG", "IMG_D.JPG", "IMG_C.JPG", "IMG_B.JPG", "IMG_A.JPG"];

function at(day: number): number {
  return Math.floor(new Date(2024, 5, day, 12).getTime() / 1000);
}

const TIMES = [6, 5, 4, 3, 2, 1].map(at);

/** One Browse.Item row, in the shape the NAS sends (docs/api-probe.md §14.4). */
function row(index: number) {
  const unit = 800_000 + index;
  return {
    id: 500_000 + index,
    filename: NAMES[index],
    type: "photo",
    time: TIMES[index],
    folder_id: 101,
    additional: {
      resolution: { width: 4000, height: 3000 },
      thumbnail: {
        unit_id: unit,
        cache_key: `${unit}_${TIMES[index]}`,
        sm: "ready",
        m: "ready",
        xl: "ready",
        orientation: 1,
      },
    },
  };
}

/** The six in the order the request asks for; `desc` of a date is the stub's own order. */
function ordered(params: URLSearchParams): number[] {
  const by = params.get("sort_by") ?? "takentime";
  const dir = params.get("sort_direction") ?? "desc";
  const indices = [0, 1, 2, 3, 4, 5];
  const value = (index: number) => (by === "filename" ? NAMES[index] : TIMES[index]);
  indices.sort((a, b) => {
    const x = value(a);
    const y = value(b);
    return typeof x === "string" ? String(x).localeCompare(String(y), "en") : Number(x) - Number(y);
  });
  return dir === "asc" ? indices : indices.reverse();
}

function routes() {
  const base = dsmRoutes({ auth: "no-otp" });
  const handler = base[ENDPOINT];
  return {
    ...base,
    [ENDPOINT]: async (request: { url: string; body?: string | null }) => {
      const params = new URLSearchParams(request.body ?? "");
      if (params.get("api") === "SYNO.Foto.Browse.Album" && params.get("method") === "list") {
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
                    thumbnail: { unit_id: 800_000, cache_key: "cover", sm: "ready", m: "ready", xl: "ready" },
                  },
                },
              ],
            },
          },
        };
      }
      if (params.get("album_id") === String(ALBUM.id)) {
        const method = params.get("method");
        if (method === "count" || method === "count_with_filter") {
          return { body: { success: true, data: { count: ALBUM.itemCount } } };
        }
        if (method === "list" || method === "list_with_filter") {
          const offset = Number(params.get("offset") ?? 0);
          const limit = Number(params.get("limit") ?? 120);
          const list = ordered(params).slice(offset, offset + limit).map(row);
          return { body: { success: true, data: { list } } };
        }
      }
      return handler(request);
    },
  };
}

/** The file name the lightbox is showing: the tile's own label is not text. */
async function shownName(app: App): Promise<string> {
  await app.press("id:tile >> nth=0");
  await app.waitUntil(() => app.texts().some((text) => NAMES.some((name) => text.includes(name))), {
    timeout: 10_000,
  });
  const text = app.texts().find((entry) => NAMES.some((name) => entry.includes(name))) ?? "";
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:tile >> nth=0") || true, { timeout: 3000 });
  await app.wait(300);
  const found = NAMES.find((name) => text.includes(name));
  return found ?? "";
}

async function openAlbum(app: App): Promise<void> {
  await goAlbums(app);
  await app.waitFor("id:album-77", { timeout: 10_000 });
  await app.press("id:album-77");
  await app.waitFor("id:album-photos", { timeout: 10_000 });
  await app.waitUntil(() => app.count("id:tile") > 0, { timeout: 10_000 });
  await app.wait(300);
}

async function pick(app: App, option: string): Promise<void> {
  await app.press("id:toolbar-more");
  await app.waitFor("id:more-sort", { timeout: 5000 });
  await app.press("id:more-sort");
  await app.waitFor("id:sort-menu", { timeout: 5000 });
  await app.press(`id:sort-option-${option}`);
  await app.waitUntil(() => !app.shows("id:sort-menu"), { timeout: 5000 });
  await app.wait(500);
}

test("a file-name order drops the months, the axis and the month jump", async () => {
  const app = await open("../FixtureCache.tsx", { network: routes(), width: 1280, height: 860 });
  await openAlbum(app);

  // The album opens newest first, with the month bar and the axis a date order has.
  expect(app.shows("id:album-sticky-month")).toBe(true);
  expect(app.shows("id:album-axis")).toBe(true);
  expect(app.shows("id:month-jump")).toBe(true);
  expect(await shownName(app)).toBe("IMG_F.JPG");

  await pick(app, "filename-asc");

  // One flat run: the A name is first, and no month or year is claimed.
  expect(app.shows("id:album-sticky-month")).toBe(false);
  expect(app.shows("id:album-axis")).toBe(false);
  expect(app.shows("id:month-jump")).toBe(false);
  expect(await shownName(app)).toBe("IMG_A.JPG");

  // Back to a date order: the bar, the axis and the jump are back, and so is the order.
  await pick(app, "takentime-desc");
  expect(app.shows("id:album-sticky-month")).toBe(true);
  expect(app.shows("id:album-axis")).toBe(true);
  expect(app.shows("id:month-jump")).toBe(true);
  expect(await shownName(app)).toBe("IMG_F.JPG");
});

test("a restart keeps each view's order, and the album it was left in", async () => {
  // The view on disk: album 77 was left open, in file-name order, the library in date order.
  const app = await open("../FixtureAlbumSort.tsx", { network: routes(), width: 1280, height: 860 });

  // The album itself comes back open, the way it was left: flat, A first, no month
  // or year claimed — not the chooser, and not a different order.
  await app.waitFor("id:album-photos", { timeout: 20_000 });
  await app.waitUntil(() => app.count("id:tile") > 0, { timeout: 10_000 });
  expect(app.shows("id:album-grid")).toBe(false);
  expect(app.shows("id:album-sticky-month")).toBe(false);
  expect(app.shows("id:album-axis")).toBe(false);
  expect(await shownName(app)).toBe("IMG_A.JPG");

  // Changing it again writes the album's order beside the library's, not over it.
  await pick(app, "takentime-desc");
  await app.waitUntil(() => {
    const text = app.texts().find((entry) => entry.startsWith('{"version":'));
    if (text === undefined) return false;
    const view = JSON.parse(text) as { sort?: string; albumSorts?: Record<string, string> };
    return view.sort === "takentime:desc" && view.albumSorts?.["77"] === "takentime:desc";
  }, { timeout: 10_000 });
  expect(await shownName(app)).toBe("IMG_F.JPG");
});

test("an album's order is its own, and the library keeps another", async () => {
  const app = await open("../FixtureCache.tsx", { network: routes(), width: 1280, height: 860 });
  await openAlbum(app);
  await pick(app, "filename-desc");
  expect(await shownName(app)).toBe("IMG_F.JPG");

  // The library still groups by month and still jumps: the album's order did not leak.
  await goTimeline(app);
  await app.waitFor("id:photo-grid", { timeout: 10_000 });
  expect(app.shows("id:month-jump")).toBe(true);
  expect(app.shows("id:timeline-axis")).toBe(true);
  expect(app.shows("id:sticky-month")).toBe(true);

  // And the album kept the order it was given.
  await openAlbum(app);
  expect(app.shows("id:album-axis")).toBe(false);
  expect(await shownName(app)).toBe("IMG_F.JPG");
});
