// The month box, end to end on the album grid: every shape of a typed month, the
// list that says where Enter will go, and the landing itself — the month's own header
// exactly under the sticky bar, its first photo row directly below, the bar naming it
// and the year rail marking its year (specs §9.3).
//
// The offsets asserted here are read from the drawn grid (`layout`), never from a
// constant: a jump that lands short or a row too far shows up as a mismatch.
import { expect, open, test, type App } from "nsh/test";
import { dsmRoutes, ENDPOINT } from "./fixtures/dsm";
import { goAlbums } from "./fixtures/nav";

const ALBUM = { id: 88, name: "四个月", itemCount: 120 };

/** Feb 2025, Jun 2024, Mar 2024, Nov 2023: four months over three years, newest first. */
const MONTHS = [
  { year: 2025, month: 2, count: 30 },
  { year: 2024, month: 6, count: 30 },
  { year: 2024, month: 3, count: 30 },
  { year: 2023, month: 11, count: 30 },
];

const ITEMS = MONTHS.flatMap((m, mi) =>
  Array.from({ length: m.count }, (_, i) => ({
    name: `M${String(m.month).padStart(2, "0")}_${String(m.count - i).padStart(2, "0")}.JPG`,
    at: Math.floor(new Date(m.year, m.month - 1, 1, 12).getTime() / 1000) + (m.count - i) * 60,
    unit: 800_000 + mi * 1000 + i,
  })),
);

/** One Browse.Item row, in the shape the NAS sends (docs/api-probe.md §14.4). */
function row(index: number) {
  const item = ITEMS[index];
  return {
    id: 800_000 + index,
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
          return { body: { success: true, data: { list: ITEMS.slice(offset, offset + limit).map((_, i) => row(offset + i)) } } };
        }
      }
      return handler(request);
    },
  };
}

async function openAlbum(): Promise<App> {
  // The axis opens on hover: a desktop host is what has a pointer.
  const app = await open("../FixtureCache.tsx", { clock: {}, network: routes(), width: 1280, height: 860, platform: "windows" });
  await goAlbums(app);
  await app.waitFor(`id:album-${ALBUM.id}`, { timeout: 20_000 });
  await app.press(`id:album-${ALBUM.id}`);
  await app.waitFor("id:album-photos", { timeout: 20_000 });
  await app.waitUntil(() => app.count("id:tile") > 0, { timeout: 20_000 });
  await app.clock!.runFor(300);
  return app;
}

function barBottom(app: App): number {
  const bar = app.layout("id:album-sticky-month");
  if (bar === null) throw new Error("the sticky bar is not on screen");
  return bar.y + bar.height;
}

function atBarTop(app: App, header: number): number {
  const view = app.layout(`id:album-header-${header}`);
  if (view === null) throw new Error(`header ${header} is not on screen`);
  return view.y - barBottom(app);
}

/** Waits until the month's header sits right under the bar; returns the gap it measured. */
async function waitHeaderUnderBar(app: App, header: number): Promise<number> {
  await app.waitUntil(() => {
    const view = app.layout(`id:album-header-${header}`);
    return view !== null && Math.abs(view.y - barBottom(app)) <= 0.5;
  }, { timeout: 10_000 });
  return atBarTop(app, header);
}

function barMonth(app: App): string {
  return app.accessibility("id:album-sticky-month")?.name ?? "";
}

async function typeMonth(app: App, text: string): Promise<void> {
  await app.type("id:month-jump", text);
  await app.waitUntil(() => app.shows("id:month-list"), { timeout: 5000 });
}

test("the box takes the shapes a person writes, and says where Enter goes", async () => {
  const app = await openAlbum();

  // 2024/3 and 2403 are the same month, named in the list before Enter is pressed.
  await typeMonth(app, "2024/3");
  expect(app.texts()).toContain("2024 年 3 月");
  expect(app.texts()).toContain("· 30 张");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:month-list"), { timeout: 5000 });

  await typeMonth(app, "2403");
  expect(app.texts()).toContain("2024 年 3 月");
  await app.keyboard.press("escape");

  // A bare 3 is the nearest March, and the row says how far above it is.
  await typeMonth(app, "3");
  expect(app.count("id:month-choice-0")).toBe(1);
  expect(app.texts()).toContain("2024 年 3 月");
  await app.keyboard.press("escape");

  // A year is its months, newest first like the timeline.
  await typeMonth(app, "2024");
  expect(app.count("id:month-choice-0")).toBe(1);
  expect(app.count("id:month-choice-1")).toBe(1);
  expect(app.count("id:month-choice-2")).toBe(0);
  await app.keyboard.press("escape");

  // A month that cannot exist is a month with no photos: the nearest month is the
  // one row, with no message about it.
  await typeMonth(app, "2099-13");
  expect(app.count("id:month-choice-0")).toBe(1);
  expect(app.texts()).toContain("2025 年 2 月");
  expect(app.texts().some((text) => text.startsWith("没有"))).toBe(false);
  expect(app.count("id:month-note")).toBe(0);
  await app.keyboard.press("escape");
});

test("a jump lands the month's header under the bar, up and down the album", async () => {
  const app = await openAlbum();
  const bar = app.layout("id:album-sticky-month");
  if (bar === null) throw new Error("no bar");
  expect(bar.height).toBe(34);

  // Down to the middle month, typed as 2403.
  await typeMonth(app, "2403");
  await app.keyboard.press("enter");
  expect(await waitHeaderUnderBar(app, 2)).toBe(0);
  const header = app.layout("id:album-header-2");
  // The month's first photo row is the first row under its header.
  const firstTile = app.layout("label:M03_30.JPG");
  expect(firstTile).not.toBe(null);
  expect(Math.abs((firstTile?.y ?? 0) - ((header?.y ?? 0) + (header?.height ?? 0)))).toBeLessThanOrEqual(0.5);
  expect(barMonth(app)).toBe("2024 年 3 月");
  await app.hover("id:album-axis");
  expect(app.accessibility("id:album-axis-2024")?.selected).toBe(true);
  expect(app.accessibility("id:album-axis-2025")?.selected).toBe(false);
  // The box is empty again, so the next month is typed without a delete key.
  expect(app.shows("id:month-list")).toBe(false);

  // Up to the first month: the scroll clamps at 0, its header at the grid's top.
  await typeMonth(app, "2025");
  await app.keyboard.press("enter");
  await app.waitUntil(() => barMonth(app) === "2025 年 2 月", { timeout: 10_000 });
  const first = app.layout("id:album-header-0");
  expect(Math.abs((first?.y ?? 0) - bar.y)).toBeLessThanOrEqual(0.5);
  await app.hover("id:album-axis");
  expect(app.accessibility("id:album-axis-2025")?.selected).toBe(true);

  // A year lists its months, Down highlights the second, Enter takes it.
  await typeMonth(app, "2024");
  expect(app.texts()).toContain("2024 年 6 月");
  await app.keyboard.press("arrowdown");
  await app.keyboard.press("enter");
  expect(await waitHeaderUnderBar(app, 2)).toBe(0);
  expect(barMonth(app)).toBe("2024 年 3 月");

  // A click on a row jumps too. A year's months read newest first, so June is the
  // first row even from March: the click takes that one.
  await typeMonth(app, "2024");
  expect(app.count("id:month-choice-1")).toBe(1);
  await app.press("id:month-choice-0");
  expect(await waitHeaderUnderBar(app, 1)).toBe(0);
  expect(barMonth(app)).toBe("2024 年 6 月");

  // The last month, and the grid's end: the scroll clamps with no gap under it.
  await typeMonth(app, "2023-11");
  await app.keyboard.press("enter");
  expect(await waitHeaderUnderBar(app, 3)).toBe(0);
  expect(barMonth(app)).toBe("2023 年 11 月");
  await app.hover("id:album-axis");
  expect(app.accessibility("id:album-axis-2023")?.selected).toBe(true);

  await app.scroll("id:album-photos", 4000);
  await app.clock!.runFor(200);
  const grid = app.layout("id:album-photos");
  const last = app.layout("label:M11_01.JPG");
  expect(last).not.toBe(null);
  const bottom = (grid?.y ?? 0) + (grid?.height ?? 0);
  // The last row ends at the grid's edge (its 16 pt padding inside), never past it.
  expect((last?.y ?? 0) + (last?.height ?? 0)).toBeLessThanOrEqual(bottom + 0.5);
  expect((last?.y ?? 0) + (last?.height ?? 0)).toBeGreaterThan(bottom - 40);
  expect(barMonth(app)).toBe("2023 年 11 月");

  // A month that is not here lands on the nearest one, with nothing said first.
  await typeMonth(app, "2099-13");
  expect(app.texts()).toContain("2025 年 2 月");
  expect(app.texts().some((text) => text.startsWith("没有"))).toBe(false);
  await app.keyboard.press("enter");
  await app.waitUntil(() => app.texts().includes("已跳到 2025 年 2 月"), { timeout: 10_000 });
  expect(barMonth(app)).toBe("2025 年 2 月");
});
