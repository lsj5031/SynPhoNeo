// 地点 and 筛选 are two fields, not one row.
//
// The bug this covers: a filter was applied, then 相册 was pressed, and the photos
// that came out had nothing to do with the album — one setting was doing two jobs.
// Here the bar has two rows (where / what narrows), and an album's list is only
// ever `albumPage()`: the request carries the scalar `album_id` and no filter, the
// count is the album's own 199, and the filter is still there when the timeline
// comes back.
import { expect, open, test, type App } from "nsh/test";
import compact from "./fixtures/timeline-buckets-compact.json";
import { ALBUMS, dsmRoutes } from "./fixtures/dsm";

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
  await app.waitUntil(() => {
    const box = app.layout("id:camera-option-180");
    return box !== null && box.width > 0 && box.height > 0;
  }, { timeout: 10_000 });
  await app.press("id:camera-option-180");
  await app.waitUntil(() => app.texts().includes("60 / 60 张"), { timeout: 20_000 });
  expect(app.shows("id:chip-camera")).toBe(true);

  // Now the album place.
  await app.press("id:view-albums");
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
  expect(app.texts().some((text) => text.includes(`相册：${ALBUMS[0].name} · 199 张`))).toBe(true);

  // This DSM cannot narrow an album (§15), so the row is not here at all --
  // and the screen does not say why in words (§9.1: no copy for limits).
  expect(app.shows("id:filter-bar")).toBe(false);
  expect(app.shows("id:album-filter-note")).toBe(false);
  expect(app.texts().some((text) => text.includes("不能筛选"))).toBe(false);
  // No empty slot is left where the row would be: the grid starts under the header.
  const header = app.layout("id:album-title");
  const grid = app.layout("id:album-photos");
  if (header !== null && grid !== null) expect(grid.y - (header.y + header.height)).toBeLessThan(40);

  // Going back to the chooser and in again fetches the album's first page again:
  // no list from the last visit stands in for it.
  await app.press("id:album-back");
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
  await app.press("id:view-timeline");
  await app.waitUntil(() => app.texts().includes("60 / 60 张"), { timeout: 20_000 });
  expect(app.shows("id:chip-camera")).toBe(true);
  expect(app.shows("id:filter-bar")).toBe(true);
});

test("the bar is two rows: 地点 first, 筛选 under it", async () => {
  const app = await signIn();

  const place = app.layout("id:place-bar");
  const filters = app.layout("id:filter-bar");
  expect(place).not.toBe(null);
  expect(filters).not.toBe(null);
  if (place !== null && filters !== null) expect(filters.y).toBeGreaterThan(place.y);
  // Where the photos come from lives in the first row, not among the filters.
  expect(app.shows("id:place-bar >> id:view-timeline")).toBe(true);
  expect(app.shows("id:place-bar >> id:view-albums")).toBe(true);
  expect(app.shows("id:place-bar >> id:folder-toggle")).toBe(true);
  expect(app.shows("id:filter-bar >> id:view-timeline")).toBe(false);

  // A folder is a place too: its chip sits in the first row, not with the filters.
  await app.press("id:folder-toggle");
  await app.waitFor("id:folder-node-101", { timeout: 10_000 });
  await app.press("id:folder-node-101");
  await app.waitUntil(() => app.texts().includes("80 / 80 张"), { timeout: 15_000 });
  expect(app.shows("id:place-bar >> id:folder-chip")).toBe(true);
  expect(app.shows("id:filter-bar >> id:camera-toggle")).toBe(true);
  expect(
    app.requests().some((request) => {
      const body = request.body ?? "";
      return body.includes("list_with_filter") && body.includes(`folder_filter=${encodeURIComponent(JSON.stringify([101]))}`);
    }),
  ).toBe(true);
});
