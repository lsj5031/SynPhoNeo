// The filter bar as a user meets it: a date range, a folder, a tag, a keyword, and
// a clear that puts the whole timeline back. The stub filters for real (dsm.ts),
// so a total that shrinks is a total the NAS computed from the same condition.
import { expect, open, test } from "nsh/test";
import compact from "./fixtures/timeline-buckets-compact.json";
import { dsmRoutes, paramOf } from "./fixtures/dsm";
import { openFilter } from "./fixtures/nav";

const VIEWPORT = { width: 2600, height: 1400 };
const PASSWORD = "fixture-password";

/**
 * The whole compact fixture is loaded (or loading): 240 photos in total, with at least
 * the first page of 120 loaded. A fast runner can pull the second page before the test
 * looks, so the loaded count is checked as a range, not as one passing frame.
 */
async function expectWholeFixture(app: Awaited<ReturnType<typeof signIn>>) {
  await app.waitUntil(() => {
    const count = app.texts().find((text) => /^\d[\d,]* \/ 240 张$/.test(text));
    if (count === undefined) return false;
    const loaded = Number(count.split(" / ")[0]?.replace(/,/g, "") ?? "0");
    return loaded >= 120;
  }, { timeout: 10_000 });
  expect(monthLabels(app)[0]).toBe("2024 年 6 月");
}

function monthLabels(app: { texts: () => string[] }) {
  // The sticky month is a control now, so its name and its text are both read:
  // the months on screen are the distinct ones.
  return [
    ...new Set(
      app.texts().filter((text) => /^\d{4} 年 \d+ 月$/.test(text) || text === "未知日期" || text === "搜索结果"),
    ),
  ];
}

/** The compact fixture by default; `real` opens the captured 20,067 distribution. */
async function signIn(real = false) {
  const app = await open("../FixtureApp.tsx", {
    network: real
      ? dsmRoutes({ auth: "no-otp", total: 20067 })
      : dsmRoutes({ auth: "no-otp", buckets: compact.months, total: compact.total }),
    ...VIEWPORT,
    // The hover and the pointer the axis answers to need a desktop, not a phone.
    platform: "windows",
  });
  await app.waitFor("id:password-input", { timeout: 20_000 });
  await app.type("id:password-input", PASSWORD);
  await app.press("id:password-submit");
  await app.waitFor("label:IMG_00001.jpg", { timeout: 20_000 });
  return app;
}

/**
 * The axis's year is a click now: it narrows the library to that year (§9.1). At rest
 * the axis shows the current year only, so the pointer opens it first.
 */
async function setYear(app: Awaited<ReturnType<typeof signIn>>, year: number) {
  await app.hover("id:timeline-axis");
  await app.press(`id:axis-${year}`);
}

test("a year on the axis narrows the library, its months and its axis", async () => {
  const app = await signIn();
  await expectWholeFixture(app);

  await setYear(app, 2023);
  await app.waitUntil(() => app.texts().includes("120 / 120 张"), { timeout: 10_000 });

  // 2023-03 is the compact fixture's last month: 120 photos, IMG_00121 first.
  await app.waitUntil(() => app.shows("label:IMG_00121.jpg"), { timeout: 10_000 });
  expect(monthLabels(app)).toEqual(["2023 年 3 月"]);
  // The axis is rebuilt from the filtered buckets: 2024 no longer exists.
  await app.hover("id:timeline-axis");
  expect(app.count("id:axis-2023")).toBe(1);
  expect(app.count("id:axis-2024")).toBe(0);
  // The condition went to the NAS, not to a local filter: the last count carries
  // both ends of the range, the end as the last second of its day.
  const counts = app.requests().filter((request) => (request.body ?? "").includes("count_with_filter"));
  const sent = new URLSearchParams(counts[counts.length - 1]?.body ?? "").get("time");
  expect(sent).toBe(
    JSON.stringify([
      {
        start_time: Math.floor(Date.UTC(2023, 0, 1) / 1000),
        end_time: Math.floor(Date.UTC(2023, 11, 31) / 1000) + 86_399,
      },
    ]),
  );
  // The range is the path's last item, not a chip in the filter row.
  expect(app.texts().some((text) => text.includes("2023"))).toBe(true);
  expect(app.shows("id:chip-date")).toBe(false);

  // Scrolling inside the filtered list keeps loading with the same condition.
  await app.scroll("id:photo-grid", 1200);
  expect(app.count("id:tile")).toBeGreaterThan(10);
  expect(monthLabels(app)).toEqual(["2023 年 3 月"]);
  const listBodies = app.requests().filter((request) => (request.body ?? "").includes("list_with_filter"));
  expect(listBodies.length).toBeGreaterThan(0);
  for (const request of listBodies) expect(request.body).toContain("time=");
});

test("a folder narrows to its own photos, and the bar says which", async () => {
  const app = await signIn();

  await app.press("id:folder-toggle");
  await app.waitFor("id:folder-panel", { timeout: 10_000 });
  // The tree opens /2026 by itself; 101 is one of its months.
  await app.waitFor("id:folder-node-101", { timeout: 10_000 });
  await app.press("id:folder-node-101");
  // Every third fixture item is in folder 101: 80 of 240.
  await app.waitUntil(() => app.texts().includes("80 / 80 张"), { timeout: 10_000 });
  // The path names the folder: 文件夹 › 2026 › 家庭照片.
  expect(app.texts().some((text) => text.includes("文件夹 › 2026 › 家庭照片"))).toBe(true);
  expect(app.shows("label:IMG_00001.jpg")).toBe(true);
  // The tree's own counts carry other folder ids too; the list is what the grid got.
  const lists = app.requests().filter((request) => (request.body ?? "").includes("list_with_filter"));
  expect(lists.length).toBeGreaterThan(0);
  for (const request of lists) {
    expect(new URLSearchParams(request.body ?? "").get("folder_filter")).toBe(JSON.stringify([101]));
  }
});

test("a tag narrows to the photos that carry it", async () => {
  const app = await signIn();

  await openFilter(app, "tags");
  await app.waitFor("id:tag-panel", { timeout: 10_000 });
  await app.press("id:tag-chip-201");
  // Every fifth fixture item carries the tag: 48 of 240.
  await app.waitUntil(() => app.texts().includes("48 / 48 张"), { timeout: 10_000 });
  expect(paramOf(app.requests(), "SYNO.Foto.Browse.Item", "general_tag")).toBe(JSON.stringify([201]));
});

test("a date range and a folder stack (AND); clearing keeps the place", async () => {
  const app = await signIn();

  await setYear(app, 2023);
  await app.waitUntil(() => app.texts().includes("120 / 120 张"), { timeout: 10_000 });
  await app.press("id:folder-toggle");
  await app.waitFor("id:folder-panel", { timeout: 10_000 });
  await app.waitFor("id:folder-node-101", { timeout: 10_000 });
  await app.press("id:folder-node-101");
  // 2023-03's 120 items, every third one: 40.
  await app.waitUntil(() => app.texts().includes("40 / 40 张"), { timeout: 10_000 });
  const both = app.requests().filter((request) => (request.body ?? "").includes("count_with_filter"));
  expect(both.length).toBeGreaterThan(0);
  expect(both[both.length - 1]?.body).toContain("time=");
  expect(both[both.length - 1]?.body).toContain("folder_filter=");

  // The date range is the one condition, so its × on the path clears it (no second
  // 清空 beside it). The folder stays — a place, not a condition — with its 80 photos.
  await app.press("id:path-date-clear");
  await app.waitUntil(() => app.texts().includes("80 / 80 张"), { timeout: 10_000 });
  expect(app.shows("id:path-date")).toBe(false);

  // The path's list is the way out of the place: the library comes back.
  await app.press("id:path-open");
  await app.waitFor("id:path-all", { timeout: 10_000 });
  await app.press("id:path-all");
  await expectWholeFixture(app);
  expect(app.shows("label:IMG_00001.jpg")).toBe(true);
  await app.hover("id:timeline-axis");
  expect(app.count("id:axis-2024")).toBe(1);
});

test("a keyword says it is searching, then shows the hits (and no year axis)", async () => {
  const app = await signIn();

  await app.press("id:search-open");
  await app.type("id:keyword-input", "IMG_0001");
  // Immediately, before the 300 ms debounce and the NAS answer.
  await app.waitFor("text:搜索中…", { timeout: 1000 });
  // IMG_00010…IMG_00019: ten items, but index 18 is a video (VID_00019), so 9.
  await app.waitUntil(() => app.texts().includes("9 / 9 张"), { timeout: 20_000 });
  expect(app.count("id:tile")).toBe(9);
  expect(monthLabels(app)).toEqual(["搜索结果"]);
  // Search results have no months, so no axis either.
  expect(app.count("id:timeline-axis")).toBe(0);
  const searches = app.requests().filter((request) => (request.body ?? "").includes("SYNO.Foto.Search.Search"));
  const listItem = searches.find((request) => (request.body ?? "").includes("method=list_item"));
  expect(listItem).not.toBe(undefined);
  expect(new URLSearchParams(listItem?.body ?? "").get("keyword")).toBe("IMG_0001");
  expect(searches.some((request) => (request.body ?? "").includes("method=count_item"))).toBe(true);

  await app.press("id:filter-clear");
  await expectWholeFixture(app);
  await app.hover("id:timeline-axis");
  expect(app.count("id:axis-2024")).toBe(1);
});

test("the real 20,067 distribution filters to 2023-04 and back", async () => {
  const app = await signIn(true);
  await app.waitUntil(() => app.texts().includes("120 / 20,067 张"), { timeout: 10_000 });

  // 2023-04 holds 322 photos in the captured distribution: jump to it, then take
  // its month header as the range.
  await app.type("id:month-jump", "2023-04");
  await app.submit("id:month-jump");
  await app.waitUntil(() => monthLabels(app).includes("2023 年 4 月"), { timeout: 15_000 });
  await app.press("id:sticky-month");
  // How many rows are loaded depends on the window and on the machine: a slow runner
  // can pull a second page before this check. The total is what the filter decides.
  await app.waitUntil(() => app.texts().some((text) => text.endsWith("/ 322 张")), { timeout: 60_000 });
  expect(monthLabels(app)).toEqual(["2023 年 4 月"]);
  await app.hover("id:timeline-axis");
  expect(app.count("id:axis-2023")).toBe(1);
  expect(app.count("id:axis-2024")).toBe(0);

  await app.press("id:path-date-clear");
  await app.waitUntil(() => app.texts().includes("120 / 20,067 张"), { timeout: 10_000 });
  expect(monthLabels(app)).toEqual(["2026 年 8 月"]);
});
