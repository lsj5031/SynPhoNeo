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

/** Opens the list under the path and waits for it to be drawn. */
export async function openPath(app: App) {
  await app.press("id:path-open");
  await app.waitFor("id:path-popover", { timeout: 10_000 });
}

/** 相册: the chooser. */
export async function goAlbums(app: App) {
  await openPath(app);
  await app.waitFor("id:path-albums", { timeout: 10_000 });
  await app.press("id:path-albums");
}

/** One album's own grid. */
export async function goAlbum(app: App, id: number) {
  await openPath(app);
  await app.waitFor(`id:path-album-${id}`, { timeout: 10_000 });
  await app.press(`id:path-album-${id}`);
}

/** Back to the whole library. */
export async function goTimeline(app: App) {
  await openPath(app);
  await app.waitFor("id:path-all", { timeout: 10_000 });
  await app.press("id:path-all");
}
