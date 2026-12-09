// 地点 and 筛选 are two fields, not one row.
//
// The bug this covers: a filter was applied, then 相册 was pressed, and the photos
// that came out had nothing to do with the album — one setting was doing two jobs.
// The place is one path now (specs/synphoneo-ui.md §9.1): the last item is where the
// user is, the items before it go up a level, and one list under the path holds the
// library, the albums and the folders.
import { expect, open, test, type App } from "nsh/test";
import compact from "./fixtures/timeline-buckets-compact.json";
import { ALBUMS, dsmRoutes } from "./fixtures/dsm";
import { goAlbums, goTimeline, openPath, pressWhenSettled } from "./fixtures/nav";

const VIEWPORT = { width: 1600, height: 1000 };

async function signIn() {
  const app = await open("../FixtureApp.tsx", {
    network: dsmRoutes({ auth: "no-otp", buckets: compact.months, total: compact.total }),
    ...VIEWPORT,
  });
  await app.waitFor("id:password-input", { timeout: 20_000 });
  await app.type("id:password-input", "fixture-password");
  await app.press("id:password-submit");
  await app.waitFor("label:IMG_00001.jpg", { timeout: 20_000 });
  return app;
}

/** The album list requests the app made, as their parameters. */
function albumRequests(app: App): URLSearchParams[] {
  return app
    .requests()
    .filter((request) => (request.body ?? "").includes("SYNO.Foto.Browse.Item"))
    .filter((request) => (request.body ?? "").includes("album_id=8"))
    .map((request) => new URLSearchParams(request.body ?? ""));
}

test("a filter, then an album: the album's own photos, and the filter waits", async () => {
  const app = await signIn();

  // A camera first: 60 of the library's 240 photos.
  await app.press("id:camera-toggle");
  await app.waitFor("id:camera-option-180", { timeout: 10_000 });
  await pressWhenSettled(app, "id:camera-option-180");
  await app.waitUntil(() => app.texts().includes("60 / 60 张"), { timeout: 20_000 });
  expect(app.shows("id:chip-camera")).toBe(true);

  // Now the album place, from the path's one list.
  await goAlbums(app);
  await app.waitFor(`id:album-${ALBUMS[0].id}`, { timeout: 10_000 });
  await app.press(`id:album-${ALBUMS[0].id}`);
  await app.waitFor("id:album-photos", { timeout: 10_000 });
  await app.waitUntil(() => app.shows("id:tile"), { timeout: 20_000 });

  // Its list is the NAS's album call: scalar `album_id`, and no filter at all.
  const listed = albumRequests(app);
  expect(listed.length).toBeGreaterThan(0);
  for (const params of listed) {
    expect(params.get("album_id")).toBe("8");
    expect(params.has("camera")).toBe(false);
    expect(params.has("time")).toBe(false);
    expect(params.has("folder_filter")).toBe(false);
  }
  // The count is the album's own, not the camera's 60 and not the library's 240.
  expect(app.texts()).toContain("199 张");
  // The path says whose list this is: 相册 › <name>.
  expect(app.texts()).toContain("相册");
  expect(app.shows("id:path-current")).toBe(true);

  // This DSM cannot narrow an album (§15), so the row is not here at all --
  // and the screen does not say why in words (§9.1: no copy for limits).
  expect(app.shows("id:filter-bar")).toBe(false);
  expect(app.shows("id:album-filter-note")).toBe(false);
  expect(app.texts().some((text) => text.includes("不能筛选"))).toBe(false);
  // No empty slot is left where the row would be: the grid starts under the count.
  const header = app.layout("id:album-count");
  const grid = app.layout("id:album-photos");
  if (header !== null && grid !== null) expect(grid.y - (header.y + header.height)).toBeLessThan(40);

  // Going back to the chooser and in again fetches the album's first page again:
  // no list from the last visit stands in for it.
  await app.press("id:path-crumb-0");
  await app.waitFor(`id:album-${ALBUMS[0].id}`, { timeout: 10_000 });
  const firstVisit = albumRequests(app).filter((params) => params.get("offset") === "0").length;
  await app.press(`id:album-${ALBUMS[0].id}`);
  await app.waitUntil(() => app.shows("id:tile"), { timeout: 20_000 });
  const secondVisit = albumRequests(app).filter((params) => params.get("offset") === "0").length;
  expect(secondVisit).toBeGreaterThan(firstVisit);

  // The fifth tile is the album's fifth photo, filter or no filter.
  await app.press("label:IMG_00005.jpg");
  await app.waitFor("id:viewer-label", { timeout: 10_000 });
  expect(app.texts().some((text) => /^5 \/ \d+ · IMG_00005\.jpg$/.test(text))).toBe(true);
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:viewer-label"), { timeout: 10_000 });

  // Back on the timeline the filter is exactly where it was left.
  await goTimeline(app);
  await app.waitUntil(() => app.texts().includes("60 / 60 张"), { timeout: 20_000 });
  expect(app.shows("id:chip-camera")).toBe(true);
  expect(app.shows("id:filter-bar")).toBe(true);
});

test("the bar is two rows: the path first, 筛选 under it", async () => {
  const app = await signIn();

  const place = app.layout("id:place-bar");
  const filters = app.layout("id:filter-bar");
  expect(place).not.toBe(null);
  expect(filters).not.toBe(null);
  if (place !== null && filters !== null) expect(filters.y).toBeGreaterThan(place.y);
  // Where the photos come from lives in the first row, as a path, not among the filters.
  expect(app.shows("id:place-bar >> id:place-path")).toBe(true);
  expect(app.shows("id:place-path >> id:path-current")).toBe(true);
  expect(app.texts()).toContain("全部照片");
  expect(app.shows("id:place-bar >> id:folder-toggle")).toBe(true);
  expect(app.shows("id:filter-bar >> id:place-path")).toBe(false);
  // Three equal buttons are gone: the path replaced them.
  expect(app.shows("id:view-timeline")).toBe(false);
  expect(app.shows("id:view-albums")).toBe(false);

  // A folder is a place too: its name sits in the path, not with the filters.
  await app.press("id:folder-toggle");
  await app.waitFor("id:folder-node-101", { timeout: 10_000 });
  await app.press("id:folder-node-101");
  await app.waitUntil(() => app.texts().includes("80 / 80 张"), { timeout: 15_000 });
  expect(app.texts()).toContain("文件夹");
  expect(app.texts()).toContain("家庭照片");
  expect(app.shows("id:place-bar >> id:place-path")).toBe(true);
  expect(app.shows("id:filter-bar >> id:camera-toggle")).toBe(true);
  expect(
    app.requests().some((request) => {
      const body = request.body ?? "";
      return body.includes("list_with_filter") && body.includes(`folder_filter=${encodeURIComponent(JSON.stringify([101]))}`);
    }),
  ).toBe(true);
});

test("the item before the place goes up a level", async () => {
  const app = await signIn();

  // 相册 is a place of its own, with the library one step above it.
  await goAlbums(app);
  await app.waitFor(`id:album-${ALBUMS[0].id}`, { timeout: 10_000 });
  expect(app.texts()).toContain("全部照片");
  await app.press("id:path-crumb-0");
  await app.waitFor("id:photo-grid", { timeout: 10_000 });
  expect(app.texts()).toContain("全部照片");

  // 文件夹 › 2026 › 家庭照片: the first item is the way out of the folder.
  await app.press("id:folder-toggle");
  await app.waitFor("id:folder-node-101", { timeout: 10_000 });
  await app.press("id:folder-node-101");
  await app.waitUntil(() => app.texts().includes("80 / 80 张"), { timeout: 15_000 });
  await app.press("id:path-crumb-0");
  await app.waitUntil(() => app.texts().includes("120 / 240 张"), { timeout: 15_000 });
  expect(app.shows("id:photo-grid")).toBe(true);
});

test("one list under the path, and Esc puts it away", async () => {
  const app = await signIn();

  await openPath(app);
  // The library first, then the albums, then the folder tree: one list, no tabs.
  await app.waitFor("id:path-all", { timeout: 10_000 });
  await app.waitFor(`id:path-album-${ALBUMS[0].id}`, { timeout: 10_000 });
  await app.waitFor("id:path-folder-90", { timeout: 10_000 });
  expect(app.shows("id:path-popover")).toBe(true);

  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:path-popover"), { timeout: 10_000 });

  // Ctrl+L is the same list, from the keyboard; the arrows and Enter choose a row.
  await app.keyboard.press("mod+l");
  await app.waitFor("id:path-popover", { timeout: 10_000 });
  await app.keyboard.press("enter");
  await app.waitUntil(() => !app.shows("id:path-popover"), { timeout: 10_000 });
  expect(app.shows("id:photo-grid")).toBe(true);
});

test("a month header sets the date range, and its × lets it go", async () => {
  const app = await signIn();

  // The compact fixture starts on 2024 年 6 月: 60 of the library's 240.
  await app.waitFor("id:sticky-month", { timeout: 20_000 });
  await app.press("id:sticky-month");
  await app.waitUntil(() => app.texts().includes("60 / 60 张"), { timeout: 15_000 });
  await app.waitFor("id:path-date", { timeout: 10_000 });
  expect(app.texts()).toContain("2024年6月");
  // The condition went out as that month's own range.
  const counts = app.requests().filter((request) => (request.body ?? "").includes("count_with_filter"));
  const sent = new URLSearchParams(counts[counts.length - 1]?.body ?? "").get("time");
  expect(sent).toBe(
    JSON.stringify([
      {
        start_time: Math.floor(Date.UTC(2024, 5, 1) / 1000),
        end_time: Math.floor(Date.UTC(2024, 6, 0) / 1000) + 86_399,
      },
    ]),
  );

  // The × on the path is the way back to the whole library.
  await app.press("id:path-date-clear");
  await app.waitUntil(() => app.texts().includes("120 / 240 张"), { timeout: 15_000 });
  expect(app.shows("id:path-date")).toBe(false);
  // And the date lives in the path, not in the filter row.
  expect(app.shows("id:date-from")).toBe(false);
  expect(app.shows("id:date-to")).toBe(false);
  expect(app.shows("id:chip-date")).toBe(false);
  expect(app.shows("id:filter-bar >> id:camera-toggle")).toBe(true);
});
