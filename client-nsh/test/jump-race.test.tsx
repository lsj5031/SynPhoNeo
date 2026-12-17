// A jump that meets a load still on the wire, or an album changed under it, must
// not land somewhere else: it waits for the page, or it is dropped. And the box
// always names the month the view is on — after the landing, and after a drop.
import { expect, open, test, type App } from "nsh/test";
import { dsmRoutes, ENDPOINT } from "./fixtures/dsm";
import { goAlbums } from "./fixtures/nav";

const A = { id: 88, name: "六年", itemCount: 360 };
const B = { id: 89, name: "两次", itemCount: 120 };

/** Two months a page, newest first; the oldest is the third page. */
const A_MONTHS = [
  { year: 2025, month: 2, count: 60 },
  { year: 2024, month: 12, count: 60 },
  { year: 2024, month: 6, count: 60 },
  { year: 2024, month: 3, count: 60 },
  { year: 2023, month: 11, count: 60 },
  { year: 2018, month: 2, count: 60 },
];

/** Both months on its first page: 2019 年 1 月 is the nearest to 2018 年 2 月. */
const B_MONTHS = [
  { year: 2022, month: 5, count: 60 },
  { year: 2019, month: 1, count: 60 },
];

const A_PHOTOS = A_MONTHS.flatMap((month, mi) =>
  Array.from({ length: month.count }, (_, i) => ({
    year: month.year,
    month: month.month,
    day: 1 + (i % 27),
    minute: i,
    unit: 700_000 + mi * 1000 + i,
  })),
);

const B_PHOTOS = B_MONTHS.flatMap((month, mi) =>
  Array.from({ length: month.count }, (_, i) => ({
    year: month.year,
    month: month.month,
    day: 1 + (i % 27),
    minute: i,
    unit: 800_000 + mi * 1000 + i,
  })),
);

/** One Browse.Item row, in the shape the NAS sends (docs/api-probe.md §14.4). */
function photo(index: number, entry: (typeof A_PHOTOS)[number]) {
  const at = Math.floor(new Date(entry.year, entry.month - 1, entry.day, 12, entry.minute).getTime() / 1000);
  return {
    id: index + 1,
    filename: `IMG_${String(index + 1).padStart(5, "0")}.jpg`,
    type: "photo",
    time: at,
    folder_id: 101,
    additional: {
      resolution: { width: 4000, height: 3000 },
      thumbnail: { unit_id: entry.unit, cache_key: `${entry.unit}_${at}`, sm: "ready", m: "ready", xl: "ready", orientation: 1 },
    },
  };
}

const A_ROWS = A_PHOTOS.map((entry, index) => photo(index, entry));
const B_ROWS = B_PHOTOS.map((entry, index) => photo(index, entry));

/** Holds an album's later pages for `hold` ms, like a NAS still reading them. */
function routes(hold: (albumId: number, offset: number) => number) {
  const base = dsmRoutes({ auth: "no-otp" });
  const handler = base[ENDPOINT];
  return {
    ...base,
    [ENDPOINT]: async (request: { url: string; body?: string | null }) => {
      const params = new URLSearchParams(request.body ?? "");
      const api = params.get("api");
      const method = params.get("method");
      if (api === "SYNO.Foto.Browse.Album" && method === "list") {
        return {
          body: {
            success: true,
            data: {
              list: [A, B].map((album) => ({
                id: album.id,
                name: album.name,
                item_count: album.itemCount,
                type: "normal",
                shared: false,
                additional: {
                  thumbnail: { unit_id: 700_000, cache_key: `cover-${album.id}`, sm: "ready", m: "ready", xl: "ready" },
                },
              })),
            },
          },
        };
      }
      if (api === "SYNO.Foto.Browse.Item" && method === "list") {
        const albumId = Number(params.get("album_id") ?? 0);
        const rows = albumId === A.id ? A_ROWS : albumId === B.id ? B_ROWS : null;
        if (rows !== null) {
          const offset = Number(params.get("offset") ?? 0);
          const limit = Number(params.get("limit") ?? 120);
          const wait = hold(albumId, offset);
          const response = { body: { success: true, data: { list: rows.slice(offset, offset + limit) } } };
          return wait > 0 ? { ...response, delay: wait } : response;
        }
      }
      return handler(request);
    },
  };
}

/** The album page requests the app has made, as `album/offset`. */
function pageAsks(app: App): string[] {
  return app
    .requests()
    .filter((request) => (request.body ?? "").includes("SYNO.Foto.Browse.Item"))
    .filter((request) => (request.body ?? "").includes("method=list"))
    .map((request) => {
      const params = new URLSearchParams(request.body ?? "");
      return `${params.get("album_id")}/${params.get("offset")}`;
    });
}

function barMonth(app: App): string {
  return app.accessibility("id:album-sticky-month")?.name ?? "";
}

async function openAlbum(app: App, id: number): Promise<void> {
  await goAlbums(app);
  await app.waitFor(`id:album-${id}`, { timeout: 20_000 });
  await app.press(`id:album-${id}`);
  await app.waitFor("id:album-photos", { timeout: 20_000 });
  await app.waitUntil(() => app.count("id:tile") > 0, { timeout: 20_000 });
}

test("a jump waits for the page on the wire, then lands on the month it named", async () => {
  // The album's first page is held for three seconds: the jump meets it mid-flight.
  const app = await open("../FixtureCache.tsx", { clock: {},
    network: routes((albumId) => (albumId === A.id ? 3000 : 0)),
    width: 1400,
    height: 900,
  });
  await goAlbums(app);
  await app.waitFor(`id:album-${A.id}`, { timeout: 20_000 });
  await app.press(`id:album-${A.id}`);
  await app.waitUntil(() => app.texts().some((text) => text.includes(`相册 › ${A.name}`)), { timeout: 10_000 });
  // The first page lands; the later pages are still held for three seconds each.
  await app.waitUntil(() => barMonth(app) === "2025 年 2 月", { timeout: 10_000 });

  // The box offers the month asked for, with how far away it is, and says the count
  // comes with the read.
  await app.type("id:month-jump", "2024-03");
  await app.waitUntil(() => app.texts().includes("2024 年 3 月"), { timeout: 5000 });
  expect(app.texts().some((text) => text.startsWith("读取相册后显示张数"))).toBe(true);
  // The box names the month asked for; the bar still names the one on screen.
  expect(barMonth(app)).toBe("2025 年 2 月");

  await app.submit("id:month-jump");

  // It lands on the month it named, its header exactly under the bar, and the box goes
  // back to its placeholder, so the next month starts clean.
  await app.waitUntil(() => barMonth(app) === "2024 年 3 月", { timeout: 20_000 });
  expect(app.value("id:month-jump")).toBe("");
  const bar = app.layout("id:album-sticky-month");
  const header = app.layout("id:album-header-3");
  expect(bar).not.toBe(null);
  expect(header).not.toBe(null);
  expect(Math.abs((header?.y ?? 0) - ((bar?.y ?? 0) + (bar?.height ?? 0)))).toBeLessThanOrEqual(0.5);
});

test("a jump is dropped when another album opens under it, and the box tells the truth", async () => {
  // Every page of the first album is slow, so its jump is still reading when the
  // other album opens.
  const app = await open("../FixtureCache.tsx", { clock: {},
    network: routes((albumId, offset) => (albumId === A.id && offset > 0 ? 1200 : 0)),
    width: 1400,
    height: 900,
  });
  await openAlbum(app, A.id);
  await app.waitUntil(() => barMonth(app) === "2025 年 2 月", { timeout: 20_000 });

  await app.type("id:month-jump", "2018-02");
  await app.submit("id:month-jump");
  await app.waitUntil(() => pageAsks(app).includes(`${A.id}/120`), { timeout: 10_000 });

  // Another album opens while that jump is still on its way.
  await app.keyboard.press("escape");
  await app.waitFor(`id:album-${B.id}`, { timeout: 20_000 });
  await app.press(`id:album-${B.id}`);
  await app.waitFor("id:album-photos", { timeout: 20_000 });
  await app.waitUntil(() => barMonth(app) === "2022 年 5 月", { timeout: 20_000 });

  // Long after the pages it waited for arrive, this album is still where it opened:
  // not scrolled to the month the other jump asked for, with no word about landing.
  await app.clock!.runFor(3500);
  expect(barMonth(app)).toBe("2022 年 5 月");
  expect(app.value("id:month-jump")).toBe("2022-05");
  expect(app.texts().some((text) => text.startsWith("已跳到"))).toBe(false);
});
