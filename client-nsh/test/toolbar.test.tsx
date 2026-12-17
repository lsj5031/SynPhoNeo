// The toolbar at the widths where it used to clip: every control is still reachable,
// either in the row or under 更多, and nothing is drawn outside the row. One line:
// the filters are one 筛选 entry, and sort and refresh are rows of ···.
import { expect, open, test, type App } from "nsh/test";
import { dsmRoutes } from "./fixtures/dsm";
import { goAlbums } from "./fixtures/nav";

async function openAlbumAt(width: number, height: number): Promise<App> {
  const app = await open("../FixtureCache.tsx", { clock: {}, network: dsmRoutes(), width, height });
  // The window's own size wins over the open option; make the viewport the width under test.
  await app.setViewport(width, height);
  await goAlbums(app);
  await app.waitFor("id:album-8", { timeout: 20_000 });
  await app.press("id:album-8");
  await app.waitFor("id:album-photos", { timeout: 20_000 });
  return app;
}

/** The toolbar's box, waited for until the row has measured itself. */
async function bar(app: App) {
  await app.waitUntil(() => app.layout("id:main-toolbar") !== null, { timeout: 5_000 });
  const box = app.layout("id:main-toolbar");
  if (box === null) throw new Error("no toolbar");
  return box;
}

function inside(app: App, barBox: { x: number; y: number; width: number; height: number }, id: string) {
  const box = app.layout(`id:${id}`);
  expect(box).not.toBe(null);
  if (box === null) return;
  // Nothing of it is left of or above the bar, and nothing of it past its end.
  expect(box.x).toBeGreaterThanOrEqual(barBox.x - 0.5);
  expect(box.x + box.width).toBeLessThanOrEqual(barBox.x + barBox.width + 0.5);
  expect(box.y).toBeGreaterThanOrEqual(barBox.y - 0.5);
  expect(box.y + box.height).toBeLessThanOrEqual(barBox.y + barBox.height + 0.5);
}

test("at 1100 the album toolbar keeps its primary actions in the row and folds the rest", async () => {
  const app = await openAlbumAt(1100, 860);
  const box = await bar(app);

  for (const id of ["path-current", "month-jump", "toolbar-more"]) {
    expect(app.shows(`id:${id}`)).toBe(true);
    inside(app, box, id);
  }
  // Sort and refresh are rows of the menu now, not buttons of the row.
  expect(app.shows("id:sort-open")).toBe(false);
  expect(app.shows("id:refresh")).toBe(false);
  expect(app.shows("id:density-large")).toBe(false);
  expect(app.shows("id:settings-open")).toBe(false);

  await app.press("id:toolbar-more");
  await app.waitFor("id:toolbar-more-menu", { timeout: 5_000 });
  for (const id of [
    "more-sort",
    "more-refresh",
    "more-density-small",
    "more-density-medium",
    "more-density-large",
    "more-folder",
    "more-palette",
    "more-help",
    "more-settings",
  ]) {
    expect(app.shows(`id:${id}`)).toBe(true);
  }
  // The first row opens the same sort menu the ⇅ used to.
  await app.press("id:more-sort");
  await app.waitFor("id:sort-menu", { timeout: 5_000 });
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:sort-menu"), { timeout: 5_000 });

  // And a press in the menu runs the action and puts the menu away.
  await app.press("id:toolbar-more");
  await app.waitFor("id:toolbar-more-menu", { timeout: 5_000 });
  await app.press("id:more-density-large");
  expect(app.shows("id:toolbar-more-menu")).toBe(false);
  expect(app.shows("id:toolbar-more")).toBe(true);
});

test("at the minimum width every control is still reachable and inside the row", async () => {
  // 960 x 640 is the window's minimum (App.tsx).
  const app = await openAlbumAt(960, 640);
  const box = await bar(app);

  for (const id of ["path-current", "month-jump", "toolbar-more"]) {
    expect(app.shows(`id:${id}`)).toBe(true);
    inside(app, box, id);
  }
  expect(app.shows("id:switch-account")).toBe(false);

  await app.press("id:toolbar-more");
  await app.waitFor("id:toolbar-more-menu", { timeout: 5_000 });
  // The narrowest row: the account moves into the menu, so it is not lost.
  expect(app.shows("id:more-switch")).toBe(true);
  expect(app.shows("id:more-folder")).toBe(true);
  expect(app.shows("id:more-sort")).toBe(true);
  expect(app.shows("id:more-refresh")).toBe(true);

  // The keyboard reaches the same actions through Ctrl+K, without the menu.
  await app.keyboard.press("escape");
  await app.keyboard.press("mod+k");
  await app.type("id:command-input", "文件夹");
  await app.keyboard.press("enter");
  await app.waitFor("id:folder-panel", { timeout: 5_000 });
});

test("at the minimum width the library toolbar fits its search and its primary actions", async () => {
  const app = await open("../FixtureCache.tsx", { clock: {}, network: dsmRoutes(), width: 960, height: 640 });
  await app.setViewport(960, 640);
  await app.waitFor("id:main-toolbar", { timeout: 20_000 });
  await app.clock!.runFor(500);
  const box = await bar(app);

  for (const id of ["path-current", "search-open", "filter-open", "month-jump", "toolbar-more"]) {
    expect(app.shows(`id:${id}`)).toBe(true);
    inside(app, box, id);
  }
  // The count is the first thing to give way, so the row has room for a readable search.
  expect(app.shows("id:count-label")).toBe(false);
  // The magnifier opens the field in place, still inside the row.
  await app.press("id:search-open");
  await app.waitUntil(() => app.shows("id:search-field") || app.shows("id:search-focused"), { timeout: 5_000 });
  expect(app.shows("id:search-open")).toBe(false);
  inside(app, box, app.shows("id:search-focused") ? "search-focused" : "search-field");
});
