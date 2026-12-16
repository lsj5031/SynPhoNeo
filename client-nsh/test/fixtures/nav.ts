// The place path is the one way to the albums and to a folder now: tests open its
// list and press a row (specs/synphoneo-ui.md §9.1 — one path, not three buttons).
import type { open } from "nsh/test";

type App = Awaited<ReturnType<typeof open>>;

/**
 * Presses a control only once it has a box and the box stopped moving: a node that
 * mounted this frame, or that a cache snapshot is about to reorder, would take the
 * press somewhere else and the click would look swallowed.
 */
export async function pressWhenSettled(app: App, testID: string) {
  let previous = "";
  await app.waitUntil(() => {
    const box = app.layout(testID);
    const now = box === null ? "" : `${box.x},${box.y},${box.width},${box.height}`;
    const settled = now !== "" && now === previous;
    previous = now;
    return settled;
  }, { timeout: 10_000 });
  await app.press(testID);
}

/**
 * 筛选 is one entry in the toolbar now: it opens the menu the old row held, and a
 * choice there opens the same panel as before.
 */
export async function openFilter(app: App, choice: "camera" | "lens" | "type" | "tags") {
  if (!app.shows("id:filter-menu")) await app.press("id:filter-open");
  await app.waitFor(`id:filter-menu-${choice}`, { timeout: 10_000 });
  await app.press(`id:filter-menu-${choice}`);
}

/** Opens the list under the path and waits for it to be drawn. */
export async function openPath(app: App) {
  // The album list has no breadcrumb and no chevron: its back arrow is the way
  // to the library, where the one list lives.
  if (!app.shows("id:path-open")) {
    await app.press("id:path-up");
    await app.waitFor("id:path-open", { timeout: 10_000 });
  }
  await app.press("id:path-open");
  await app.waitFor("id:path-popover", { timeout: 10_000 });
}

/** 相册: the chooser. */
export async function goAlbums(app: App) {
  await openPath(app);
  await app.waitFor("id:path-albums", { timeout: 10_000 });
  // A long album list can still be laying out when the first press lands.
  for (let attempt = 0; attempt < 3; attempt++) {
    await pressWhenSettled(app, "id:path-albums");
    await app.wait(300);
    if (!app.shows("id:path-popover")) return;
  }
}

/** One album's own grid. */
export async function goAlbum(app: App, id: number) {
  await openPath(app);
  await app.waitFor(`id:path-album-${id}`, { timeout: 10_000 });
  await app.press(`id:path-album-${id}`);
}

/**
 * What the lightbox says to a reader (`viewer-label`'s name): its place and the
 * file's name. The top-left line paints the place only (specs §9.7).
 */
export function viewerSpoken(app: App): string {
  return app.accessibility("id:viewer-label")?.label ?? "";
}

/** Back to the whole library. */
export async function goTimeline(app: App) {
  await openPath(app);
  await app.waitFor("id:path-all", { timeout: 10_000 });
  await app.press("id:path-all");
}
