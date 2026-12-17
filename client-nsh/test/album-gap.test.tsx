// Months can have gaps: an album with January and May has nothing between them.
// Leo's rule: a missing month is not an error. Type `2025-2` and the nearest month
// that has photos is the one row, with no sentence in front of it, and Enter goes
// there. Two months as near as each other go to the earlier one. A year with no
// photos, a month of 13 and a month past the end all read the same way.
import { expect, open, test, type App } from "nsh/test";
import { dsmRoutes, ENDPOINT } from "./fixtures/dsm";
import { goAlbums } from "./fixtures/nav";

const ALBUM = { id: 99, name: "缺月", itemCount: 90 };

/** May 2025, Jan 2025, Jul 2024: Feb, Mar and Apr 2025 have no photos at all. */
const MONTHS = [
  { year: 2025, month: 5, count: 30 },
  { year: 2025, month: 1, count: 30 },
  { year: 2024, month: 7, count: 30 },
];

const ITEMS = MONTHS.flatMap((m, mi) =>
  Array.from({ length: m.count }, (_, i) => ({
    name: `G${String(m.month).padStart(2, "0")}_${String(m.count - i).padStart(2, "0")}.JPG`,
    at: Math.floor(new Date(m.year, m.month - 1, 1, 12).getTime() / 1000) + (m.count - i) * 60,
    unit: 900_000 + mi * 1000 + i,
  })),
);

/** 130 photos in two months five apart, so the album needs two pages. */
const LONG_MONTHS = [
  { year: 2025, month: 5, count: 70 },
  { year: 2025, month: 1, count: 60 },
];
const LONG_ITEMS = LONG_MONTHS.flatMap((m, mi) =>
  Array.from({ length: m.count }, (_, i) => ({
    name: `L${String(m.month).padStart(2, "0")}_${String(m.count - i).padStart(2, "0")}.JPG`,
    at: Math.floor(new Date(m.year, m.month - 1, 1, 12).getTime() / 1000) + (m.count - i) * 60,
    unit: 800_000 + mi * 1000 + i,
  })),
);
const LONG_ALBUM = { id: 98, name: "长", itemCount: LONG_ITEMS.length };

function rowOf(items: typeof ITEMS, index: number) {
  const item = items[index];
  return {
    id: 900_000 + index,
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

function row(index: number) {
  return rowOf(ITEMS, index);
}

function routesFor(items: typeof ITEMS, album: { id: number; name: string; itemCount: number }) {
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
                  id: album.id,
                  name: album.name,
                  item_count: album.itemCount,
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
      if (params.get("album_id") === String(album.id)) {
        const method = params.get("method");
        if (method === "count" || method === "count_with_filter") {
          return { body: { success: true, data: { count: album.itemCount } } };
        }
        if (method === "list" || method === "list_with_filter") {
          const offset = Number(params.get("offset") ?? 0);
          const limit = Number(params.get("limit") ?? 120);
          return { body: { success: true, data: { list: items.slice(offset, offset + limit).map((_, i) => rowOf(items, offset + i)) } } };
        }
      }
      return handler(request);
    },
  };
}

function routes() {
  return routesFor(ITEMS, ALBUM);
}

async function openAlbum(items = ITEMS, album = ALBUM): Promise<App> {
  // The axis opens on hover: a desktop host is what has a pointer.
  const app = await open("../FixtureCache.tsx", { clock: {}, network: routesFor(items, album), width: 1280, height: 860, platform: "windows" });
  await goAlbums(app);
  await app.waitFor(`id:album-${album.id}`, { timeout: 20_000 });
  await app.press(`id:album-${album.id}`);
  await app.waitFor("id:album-photos", { timeout: 20_000 });
  await app.waitUntil(() => app.count("id:tile") > 0, { timeout: 20_000 });
  await app.clock!.runFor(300);
  return app;
}

function barMonth(app: App): string {
  return app.accessibility("id:album-sticky-month")?.name ?? "";
}

async function typeMonth(app: App, text: string): Promise<void> {
  await app.type("id:month-jump", text);
  await app.waitUntil(() => app.shows("id:month-list"), { timeout: 5000 });
}

/** Waits until the month's header sits right under the bar, and returns the gap. */
async function headerGap(app: App, header: number): Promise<number> {
  const bar = app.layout("id:album-sticky-month");
  if (bar === null) throw new Error("the sticky bar is not on screen");
  await app.waitUntil(() => {
    const view = app.layout(`id:album-header-${header}`);
    return view !== null && Math.abs(view.y - (bar.y + bar.height)) <= 0.5;
  }, { timeout: 10_000 });
  const barAgain = app.layout("id:album-sticky-month");
  const view = app.layout(`id:album-header-${header}`);
  if (barAgain === null || view === null) throw new Error("the header went away");
  return view.y - (barAgain.y + barAgain.height);
}

/** No error, no warning, no note: a month with no photos says nothing. */
function saysNothingIsMissing(app: App): void {
  expect(app.count("id:month-note")).toBe(0);
  expect(app.texts().some((text) => text.startsWith("没有"))).toBe(false);
  expect(app.texts().some((text) => text.includes("这里没有"))).toBe(false);
}

test("a month with no photos is the nearest month, with no message", async () => {
  const app = await openAlbum();

  // May 2025 and Jan 2025 exist, nothing between them: 2025-2 is January's row.
  await typeMonth(app, "2025-2");
  expect(app.count("id:month-choice-0")).toBe(1);
  expect(app.count("id:month-choice-1")).toBe(0);
  expect(app.texts()).toContain("2025 年 1 月");
  expect(app.texts().some((text) => text.includes("张"))).toBe(true);
  saysNothingIsMissing(app);
  await app.keyboard.press("escape");

  // 2025-4 is May's row.
  await typeMonth(app, "2025-4");
  expect(app.texts()).toContain("2025 年 5 月");
  saysNothingIsMissing(app);
  await app.keyboard.press("escape");

  // A tie goes to the earlier month: March is as near to January as to May.
  await typeMonth(app, "2025-3");
  expect(app.count("id:month-choice-0")).toBe(1);
  expect(app.count("id:month-choice-1")).toBe(0);
  expect(app.texts()).toContain("2025 年 1 月");
  saysNothingIsMissing(app);
  await app.keyboard.press("escape");

  // A bare 3 has no March to go to: the same tie, the same earlier month.
  await typeMonth(app, "3");
  expect(app.count("id:month-choice-0")).toBe(1);
  expect(app.texts()).toContain("2025 年 1 月");
  saysNothingIsMissing(app);
  await app.keyboard.press("escape");

  // A year with no photos at all: its nearest month, which is July 2024.
  await typeMonth(app, "2024");
  expect(app.count("id:month-choice-0")).toBe(1);
  expect(app.texts()).toContain("2024 年 7 月");
  saysNothingIsMissing(app);
  await app.keyboard.press("escape");

  // Past the end: the newest month, with nothing said about 2099.
  await typeMonth(app, "2099-13");
  expect(app.count("id:month-choice-0")).toBe(1);
  expect(app.texts()).toContain("2025 年 5 月");
  saysNothingIsMissing(app);
  await app.keyboard.press("escape");
});

test("an album read only to its first page still lands on a month, never on a message", async () => {
  const app = await openAlbum(LONG_ITEMS, LONG_ALBUM);

  // June 2024 is in neither month, and the album's second page is not read yet. The
  // jump reads on, finds no June, and goes to the month that is nearer: January.
  await typeMonth(app, "2024-6");
  await app.keyboard.press("enter");
  await app.waitUntil(() => barMonth(app) === "2025 年 1 月", { timeout: 20_000 });
  saysNothingIsMissing(app);
});

test("Enter takes the nearest month and lands on its header", async () => {
  const app = await openAlbum();

  // From May: 2025-2 lands on January, its header under the bar.
  await typeMonth(app, "2025-2");
  await app.keyboard.press("enter");
  expect(await headerGap(app, 1)).toBe(0);
  expect(barMonth(app)).toBe("2025 年 1 月");
  await app.hover("id:album-axis");
  expect(app.accessibility("id:album-axis-2025")?.selected).toBe(true);

  // From January: 2025-4 lands on May, the album's first month, at the top.
  await typeMonth(app, "2025-4");
  expect(app.texts()).toContain("2025 年 5 月");
  await app.keyboard.press("enter");
  await app.waitUntil(() => barMonth(app) === "2025 年 5 月", { timeout: 10_000 });
  const bar = app.layout("id:album-sticky-month");
  const first = app.layout("id:album-header-0");
  expect(bar).not.toBe(null);
  expect(Math.abs((first?.y ?? 0) - (bar?.y ?? 0))).toBeLessThanOrEqual(0.5);

  // 2024 has no photos: the row is July 2024, and Enter lands there.
  await typeMonth(app, "2024");
  await app.keyboard.press("enter");
  expect(await headerGap(app, 2)).toBe(0);
  expect(barMonth(app)).toBe("2024 年 7 月");
  await app.hover("id:album-axis");
  expect(app.accessibility("id:album-axis-2024")?.selected).toBe(true);

  // Past the end lands on the newest month, and the scroll clamps at the top.
  await typeMonth(app, "2099-13");
  await app.keyboard.press("enter");
  await app.waitUntil(() => barMonth(app) === "2025 年 5 月", { timeout: 10_000 });
  expect(app.layout("id:album-header-0")?.y ?? -1).toBeGreaterThanOrEqual(0);
});
