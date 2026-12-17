// An album's month sections: every boundary carries its own header, and the pinned
// bar names the month of the photos under it (specs §9.3).
//
// The stub album holds three months of photos, so the first screen shows more than
// one boundary: a header that only reserved space would leave the second and third
// months starting as a nameless gap, which is what these tests catch.
import { expect, open, test, type App } from "nsh/test";
import { dsmRoutes, ENDPOINT } from "./fixtures/dsm";
import { goAlbums } from "./fixtures/nav";

const ALBUM = { id: 77, name: "三个月", itemCount: 120 };

/**
 * June, May, April 2024, newest first. Forty photos a month, so the album is taller
 * than the window and the bar can be scrolled onto each month in turn.
 */
const MONTHS = [
  { year: 2024, month: 6, count: 40 },
  { year: 2024, month: 5, count: 40 },
  { year: 2024, month: 4, count: 40 },
];

const ITEMS = MONTHS.flatMap((m, mi) =>
  Array.from({ length: m.count }, (_, i) => ({
    name: `M${m.month}_${String(m.count - i).padStart(2, "0")}.JPG`,
    at: Math.floor(new Date(m.year, m.month - 1, 1, 12).getTime() / 1000) + (m.count - i) * 60,
    unit: 900_000 + mi * 1000 + i,
  })),
);

/** One Browse.Item row, in the shape the NAS sends (docs/api-probe.md §14.4). */
function row(index: number) {
  const item = ITEMS[index];
  return {
    id: 700_000 + index,
    filename: item.name,
    type: "photo",
    time: item.at,
    folder_id: 101,
    additional: {
      resolution: { width: 4000, height: 3000 },
      thumbnail: {
        unit_id: item.unit,
        cache_key: `${item.unit}_${item.at}`,
        sm: "ready",
        m: "ready",
        xl: "ready",
        orientation: 1,
      },
    },
  };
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
                    thumbnail: { unit_id: 900_000, cache_key: "cover", sm: "ready", m: "ready", xl: "ready" },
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
          const list = ITEMS.slice(offset, offset + limit).map((_, i) => row(offset + i));
          return { body: { success: true, data: { list } } };
        }
      }
      return handler(request);
    },
  };
}

async function openAlbum(app: App): Promise<void> {
  await goAlbums(app);
  await app.waitFor("id:album-77", { timeout: 10_000 });
  await app.press("id:album-77");
  await app.waitFor("id:album-photos", { timeout: 10_000 });
  await app.waitUntil(() => app.count("id:tile") > 0, { timeout: 10_000 });
  await app.clock!.runFor(300);
}

test("every month boundary draws its own header", async () => {
  const app = await open("../FixtureCache.tsx", { clock: {}, network: routes(), width: 1280, height: 860 });
  await openAlbum(app);

  // Three months, three headers, each naming its own month — not one pinned name.
  expect(app.accessibility("id:album-header-label-0")?.name).toBe("2024 年 6 月");
  expect(app.accessibility("id:album-header-label-1")?.name).toBe("2024 年 5 月");
  expect(app.accessibility("id:album-header-label-2")?.name).toBe("2024 年 4 月");
  expect(app.count("id:album-header-2")).toBe(1);
});

/** The month the pinned bar shows. */
function barMonth(app: App): string {
  return app.accessibility("id:album-sticky-month")?.name ?? "";
}

function headerMonth(app: App, index: number): string {
  return app.accessibility(`id:album-header-label-${index}`)?.name ?? "";
}

/**
 * The month the bar ought to show: that of the last boundary it has reached, whose
 * photos are the first ones under it. A header just below the bar owns the photos
 * under that header, so the comparison is against the bar's bottom edge, inclusive.
 */
function monthUnderBar(app: App): string {
  const bar = app.layout("id:album-sticky-month");
  const bottom = (bar?.y ?? 0) + (bar?.height ?? 0);
  let expected = headerMonth(app, 0);
  for (let index = 0; ; index += 1) {
    const header = app.layout(`id:album-header-${index}`);
    if (header === null) break;
    if (header.y <= bottom) expected = headerMonth(app, index);
  }
  return expected;
}

test("the pinned bar names the month under it", async () => {
  const app = await open("../FixtureCache.tsx", { clock: {}, network: routes(), width: 1280, height: 860 });
  await openAlbum(app);

  // At the top the bar names the first month, and its own header is behind the bar.
  expect(barMonth(app)).toBe("2024 年 6 月");

  // Down the grid, the name follows the photos under the bar, step by step, and it
  // reaches every month: no step names a month whose photos are not the ones shown.
  const seen: string[] = [];
  for (let step = 0; step < 8; step += 1) {
    if (step > 0) {
      await app.scroll("id:album-photos", 500);
      await app.clock!.runFor(250);
    }
    const named = barMonth(app);
    expect(named).toBe(monthUnderBar(app));
    if (seen[seen.length - 1] !== named) seen.push(named);
  }
  expect(seen).toEqual(["2024 年 6 月", "2024 年 5 月", "2024 年 4 月"]);
});
