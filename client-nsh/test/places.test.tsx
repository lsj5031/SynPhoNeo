// 地点 and 筛选 are two fields, not one row.
//
// The bug this covers: a filter was applied, then 相册 was pressed, and the photos
// that came out had nothing to do with the album — one setting was doing two jobs.
// The place is one line of text in the toolbar now (specs/synphoneo-ui.md §9.1):
// `全部照片`, `相册 › 旅行`, `文件夹 › 2026 › 家庭照片`. It costs no row of its own, so
// the toolbar and the grid top do not move when the place changes.
import { expect, open, test, type App } from "nsh/test";
import compact from "./fixtures/timeline-buckets-compact.json";
import { ALBUMS, dsmRoutes } from "./fixtures/dsm";
import { goAlbums, goTimeline, openFilter, openPath, pressWhenSettled, viewerSpoken } from "./fixtures/nav";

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
  await openFilter(app, "camera");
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
  // The count is the album's own, not the camera's 60 and not the library's 240,
  // and the toolbar's path names it: 相册 › <name>, once.
  expect(app.texts()).toContain("199 张");
  expect(app.texts()).toContain(`相册 › ${ALBUMS[0].name}`);
  expect(app.texts().filter((text) => text === ALBUMS[0].name).length).toBe(0);

  // This DSM cannot narrow an album (§15), so the entry is not here at all.
  expect(app.shows("id:filter-open")).toBe(false);

  // Up one level returns to the chooser; in again re-fetches the first page.
  await app.press("id:path-up");
  await app.waitFor(`id:album-${ALBUMS[0].id}`, { timeout: 10_000 });
  const firstVisit = albumRequests(app).filter((params) => params.get("offset") === "0").length;
  await app.press(`id:album-${ALBUMS[0].id}`);
  await app.waitUntil(() => app.shows("id:tile"), { timeout: 20_000 });
  const secondVisit = albumRequests(app).filter((params) => params.get("offset") === "0").length;
  expect(secondVisit).toBeGreaterThan(firstVisit);

  // The fifth tile is the album's fifth photo, filter or no filter.
  await app.press("label:IMG_00005.jpg");
  await app.waitFor("id:viewer-label", { timeout: 10_000 });
  expect(viewerSpoken(app)).toMatch(/^5 \/ \d+ · IMG_00005\.jpg$/);
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:viewer-label"), { timeout: 10_000 });

  // Back on the timeline the filter is exactly where it was left.
  await goTimeline(app);
  await app.waitUntil(() => app.texts().includes("60 / 60 张"), { timeout: 20_000 });
  expect(app.shows("id:chip-camera")).toBe(true);
  expect(app.shows("id:filter-open")).toBe(true);
  expect(app.texts()).toContain("全部照片");
});

test("the path is one line in the toolbar, and every filter is one entry in it", async () => {
  const app = await signIn();

  const bar = app.layout("id:main-toolbar");
  expect(bar).not.toBe(null);
  // The path lives in the toolbar itself: no second bar under it.
  expect(app.shows("id:main-toolbar >> id:place-path")).toBe(true);
  expect(app.shows("id:main-toolbar >> id:path-current")).toBe(true);
  expect(app.shows("id:place-bar")).toBe(false);
  expect(app.texts()).toContain("全部照片");
  // The grid starts right under the toolbar: the connection line that used to hold the
  // two apart is gone, and so is the filter row that came before it.
  expect(app.layout("id:photo-grid")?.y).toBe((bar?.y ?? 0) + (bar?.height ?? 0));
  expect(app.shows("id:connection-line")).toBe(false);
  // The search is a magnifier until it is opened; opened, it takes the free width.
  expect(app.shows("id:search-open")).toBe(true);
  expect(app.shows("id:search-field")).toBe(false);
  await app.press("id:search-open");
  // With the keyboard in it the field is `search-focused`; without, `search-field`.
  await app.waitUntil(() => app.shows("id:search-field") || app.shows("id:search-focused"), { timeout: 10_000 });
  const field = app.layout("id:search-field") ?? app.layout("id:search-focused");
  expect(field?.width ?? 0).toBeGreaterThan(300);
  await app.keyboard.press("escape");
  expect(app.shows("id:main-toolbar >> id:folder-toggle")).toBe(true);
  // Three equal buttons are gone for good.
  expect(app.shows("id:view-timeline")).toBe(false);
  expect(app.shows("id:view-albums")).toBe(false);

  // A folder is a place too: its name sits in the path, not with the filters.
  await app.press("id:folder-toggle");
  await app.waitFor("id:folder-node-101", { timeout: 10_000 });
  await app.press("id:folder-node-101");
  await app.waitUntil(() => app.texts().includes("80 / 80 张"), { timeout: 15_000 });
  expect(app.texts().some((text) => text.includes("文件夹 › 2026 › 家庭照片"))).toBe(true);
  expect(app.shows("id:main-toolbar >> id:path-current")).toBe(true);
  expect(app.shows("id:main-toolbar >> id:filter-open")).toBe(true);
  expect(
    app.requests().some((request) => {
      const body = request.body ?? "";
      return body.includes("list_with_filter") && body.includes(`folder_filter=${encodeURIComponent(JSON.stringify([101]))}`);
    }),
  ).toBe(true);
});

test("the toolbar keeps its height, and the album grid starts right under it", async () => {
  const app = await signIn();

  const bar = app.layout("id:main-toolbar");
  const grid = app.layout("id:photo-grid");
  expect(bar).not.toBe(null);
  expect(grid).not.toBe(null);
  const top = grid?.y ?? -1;

  await goAlbums(app);
  await app.waitFor(`id:album-${ALBUMS[0].id}`, { timeout: 10_000 });
  await app.press(`id:album-${ALBUMS[0].id}`);
  await app.waitFor("id:album-photos", { timeout: 20_000 });
  await app.waitUntil(() => app.shows("id:tile"), { timeout: 20_000 });

  // Same toolbar, same height; no filter line and no connection line in an album, so
  // right under the toolbar is the album's first row and no other bar is in between.
  const barInAlbum = app.layout("id:main-toolbar");
  const albumGrid = app.layout("id:album-photos");
  expect(barInAlbum?.height).toBe(bar?.height);
  expect(barInAlbum?.y).toBe(bar?.y);
  expect(albumGrid?.y).toBe((barInAlbum?.y ?? 0) + (barInAlbum?.height ?? 0));
  expect(albumGrid?.y ?? 0).toBe(top);
  expect(app.shows("id:filter-open")).toBe(false);

  // And back on the timeline, still nothing moved.
  await goTimeline(app);
  await app.waitFor("id:photo-grid", { timeout: 10_000 });
  expect(app.layout("id:main-toolbar")?.height).toBe(bar?.height);
  expect(app.layout("id:photo-grid")?.y).toBe(top);
});

test("the item before the place goes up a level", async () => {
  const app = await signIn();

  // 相册 is a place of its own: one step above an album is the chooser.
  await goAlbums(app);
  await app.waitFor(`id:album-${ALBUMS[0].id}`, { timeout: 10_000 });
  // The list is the place: no breadcrumb, no month box, just the back arrow.
  expect(app.shows("id:path-current")).toBe(false);
  expect(app.shows("id:month-jump")).toBe(false);
  expect(app.texts()).not.toContain("全部照片 › 相册");
  await app.press(`id:album-${ALBUMS[0].id}`);
  await app.waitFor("id:album-photos", { timeout: 20_000 });
  await app.press("id:path-up");
  await app.waitFor("id:album-grid", { timeout: 10_000 });
  expect(app.shows("id:path-up")).toBe(true);
  expect(app.shows("id:path-current")).toBe(false);
  // Controls that act on a photo list are hidden on the album chooser.
  expect(app.shows("id:folder-toggle")).toBe(false);

  // Back to the library, where the folder tree is offered.
  await app.press("id:path-up");
  await app.waitFor("id:photo-grid", { timeout: 10_000 });
  // 文件夹 › 2026 › 家庭照片: the first step up is the folder that holds it.
  await app.press("id:folder-toggle");
  await app.waitFor("id:folder-node-101", { timeout: 10_000 });
  await app.press("id:folder-node-101");
  await app.waitUntil(() => app.texts().includes("80 / 80 张"), { timeout: 15_000 });
  await app.press("id:path-up");
  await app.waitUntil(() => app.texts().some((text) => text.includes("文件夹 › 2026")), { timeout: 15_000 });
  expect(app.shows("id:photo-grid")).toBe(true);

  // From the top of the folder tree, one more step is the whole library.
  await app.press("id:path-up");
  await app.waitUntil(() => app.texts().includes("120 / 240 张"), { timeout: 15_000 });
  expect(app.texts()).toContain("全部照片");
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

test("the path's list leaves room under its last row so nothing is cut mid-line", async () => {
  const app = await signIn();
  await openPath(app);
  await app.waitFor("id:path-empty-folders", { timeout: 15_000 });
  const popover = app.layout("id:path-popover");
  const last = app.layout("id:path-empty-folders");
  expect(popover).not.toBeNull();
  expect(last).not.toBeNull();
  // The last row sits wholly inside the popover, with the bottom padding still below it.
  expect(last!.y + last!.height).toBeLessThanOrEqual(popover!.y + popover!.height - 8);
});

test("a chosen place ends the path's list, and Esc takes it from its search box", async () => {
  const app = await signIn();

  // A pressed folder row is a place chosen: the list goes away with it, and the grid
  // under it is the one the row picked.
  await openPath(app);
  await app.waitFor("id:path-folder-102", { timeout: 10_000 });
  await app.press("id:path-folder-102");
  await app.waitUntil(() => !app.shows("id:path-popover"), { timeout: 10_000 });
  await app.waitUntil(() => app.texts().some((text) => text.includes("文件夹 › 2026 › 旅行")), { timeout: 15_000 });
  expect(app.texts()).toContain("80 / 80 张");

  // The list opens with its search box holding the keyboard: typing narrows the rows,
  // and Enter on the match chooses it and ends the list the same way.
  await app.keyboard.press("mod+l");
  await app.waitFor("id:path-popover", { timeout: 10_000 });
  await app.type("id:path-search", "家庭照片");
  await app.waitFor("id:path-folder-101", { timeout: 10_000 });
  expect(app.shows("id:path-folder-102")).toBe(false);
  await app.keyboard.press("enter");
  await app.waitUntil(() => !app.shows("id:path-popover"), { timeout: 10_000 });
  await app.waitUntil(() => app.texts().some((text) => text.includes("文件夹 › 2026 › 家庭照片")), {
    timeout: 15_000,
  });

  // Esc puts the list away even with the keyboard in that box…
  await app.press("id:path-open");
  await app.waitFor("id:path-search", { timeout: 10_000 });
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:path-popover"), { timeout: 10_000 });
  // …and the next Esc belongs to whatever is under it. Nothing here, so the grid and
  // the folder stay, and no second layer was swallowed on the way.
  await app.keyboard.press("escape");
  expect(app.shows("id:photo-grid")).toBe(true);
  expect(app.shows("id:path-popover")).toBe(false);
  expect(app.texts().some((text) => text.includes("文件夹 › 2026 › 家庭照片"))).toBe(true);
});

test("a month header sets the date range, and its × lets it go", async () => {
  const app = await signIn();

  // The compact fixture starts on 2024 年 6 月: 60 of the library's 240.
  await app.waitFor("id:sticky-month", { timeout: 20_000 });
  await app.press("id:sticky-month");
  await app.waitUntil(() => app.texts().includes("60 / 60 张"), { timeout: 15_000 });
  await app.waitFor("id:path-date-clear", { timeout: 10_000 });
  expect(app.texts()).toContain("全部照片 › 2024年6月");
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
  expect(app.shows("id:path-date-clear")).toBe(false);
  // And the date lives in the path, not in the filter row.
  expect(app.shows("id:date-from")).toBe(false);
  expect(app.shows("id:date-to")).toBe(false);
  expect(app.shows("id:chip-date")).toBe(false);
  expect(app.shows("id:main-toolbar >> id:filter-open")).toBe(true);
});
