// The README's screenshots, taken by the app itself on the real library.
//
// This folder's name starts with a dot on purpose: `nsh test .` walks the app's
// test files and never enters a hidden folder, so the normal run stays headless
// and needs no NAS. `scripts/visual.sh` starts a signed-in window and drives it
// with `nsh test test/.visual/<flow>.test.tsx --attach`.
//
// The window is set to 962 x 670 points: 1924 x 1340 pixels at this machine's 2x
// scale, the size every picture in the README has.
import { open } from "nsh/test";

export type App = Awaited<ReturnType<typeof open>>;

/** Where the README reads them from; the working directory is `client-nsh`. */
export const SHOTS = "../docs/screenshots";

/** The album the README shows. */
export const ALBUM = "Sample Library";

/** The month the timeline picture shows: no faces in it. */
export const TIMELINE_MONTH = "2026-09";

/**
 * The window the visual run drives: a development session signed in as SynPhoNeo
 * on the real NAS. It says plainly when there is none, and takes no picture.
 */
export async function openLibrary(): Promise<App> {
  let app: App;
  try {
    app = await open("../../App.tsx");
  } catch (error) {
    console.log(`[visual] no window to drive: ${error instanceof Error ? error.message : error}`);
    throw new Error("visual: start a signed-in window with `nsh run --target windows` first");
  }
  try {
    // The path bar is the shell of a signed-in library; the sign-in form has none.
    await app.waitFor("id:path-open", { timeout: 90_000 });
  } catch {
    console.log(
      "[visual] the window is not signed in to the NAS: no path bar, so no library. " +
        "Sign in as SynPhoNeo in the window `nsh run --target windows` opened, then run again.",
    );
    throw new Error("visual: no signed-in library; no screenshot was taken");
  }
  await app.setViewport(962, 670);
  // The window keeps its place between runs: a lightbox or the path list left
  // open covers the toolbar the next flow starts from, and the path's first
  // press would close it instead of opening it.
  // Presses, not keys: an attached window hears the pointer even when it does not
  // hold the keyboard, and this runs first, before any step gave it the focus.
  if (app.shows("id:viewer-image")) {
    await app.press("label:关闭 (Esc)");
    await app.waitUntil(() => !app.shows("id:viewer-image"), { timeout: 15_000 });
    // The tile goes back into the grid before the next press can land on it.
    await app.wait(500);
  }
  if (app.shows("id:path-popover")) await closePath(app);
  return app;
}

/**
 * The path list, open. The window keeps this list's state between runs, so a
 * press can close it when it was already open; the second press opens it again.
 */
async function openPath(app: App) {
  await app.press("id:path-open");
  try {
    await app.waitFor("id:path-popover", { timeout: 4_000 });
  } catch {
    await app.press("id:path-open");
    await app.waitFor("id:path-popover", { timeout: 10_000 });
  }
}

/** The path list, put away: it stays open after 相册 is chosen, to pick an album. */
async function closePath(app: App) {
  if (!app.shows("id:path-popover")) return;
  await app.press("id:path-open");
  await app.waitUntil(() => !app.shows("id:path-popover"), { timeout: 10_000 });
}

/** The whole library, by date. */
export async function goTimeline(app: App) {
  await openPath(app);
  await app.waitFor("id:path-all", { timeout: 10_000 });
  await app.press("id:path-all");
}

/** The album list. */
export async function goAlbums(app: App) {
  await openPath(app);
  await app.waitFor("id:path-albums", { timeout: 10_000 });
  await app.press("id:path-albums");
}

/** The month box: typed, then Enter takes the first month it lists. */
export async function jumpTo(app: App, month: string) {
  await app.type("id:month-jump", month);
  await app.submit("id:month-jump");
}

/** Waits until the month's header is on screen and its first screen of photos is drawn. */
export async function waitForMonth(app: App, label: string) {
  await app.waitUntil(() => app.texts().some((text) => text.trim() === label), { timeout: 90_000 });
  await app.waitFor("id:tile-image", { timeout: 90_000 });
  // The tiles exist before their bytes do: a picture taken now would be empty boxes.
  await app.wait(1500);
}

/** The album the README shows, open on its own grid. */
export async function openAlbum(app: App) {
  // The window keeps its place between flows: it may already be in this album.
  const inside = app.texts().some((text) => text.includes(`相册 › ${ALBUM}`));
  if (!inside) {
    await goAlbums(app);
    await closePath(app);
    // The list names an album once; the path list, while it is open, names it too.
    await app.waitFor(`id:album-grid >> label:${ALBUM}`, { timeout: 60_000 });
    await app.press(`id:album-grid >> label:${ALBUM}`);
  }
  await app.waitFor("id:album-photos", { timeout: 60_000 });
}

/** The album list, with its covers drawn. */
export async function openAlbumList(app: App) {
  const showing = app.texts().some((text) => text.includes("全部照片 › 相册"));
  if (!showing) await goAlbums(app);
  await closePath(app);
  await app.waitFor(`id:album-grid >> label:${ALBUM}`, { timeout: 60_000 });
  // A cover exists before its bytes do: a picture taken now would be an empty box.
  await app.wait(2500);
}

/**
 * The details line under the photo, open. The press may arrive while the lightbox
 * is still putting its chrome up, so it is pressed again if the first one missed.
 */
export async function openInfo(app: App) {
  for (let attempt = 0; attempt < 3; attempt++) {
    if (app.shows("id:exif-line")) return;
    await app.press("id:info-toggle");
    await app.wait(500);
  }
  if (!app.shows("id:exif-line")) throw new Error("visual: the details line did not open");
}

/**
 * A jump lands exactly at the section's top, where the sticky month bar and the
 * month's own header both show. This much scroll puts the header under the bar
 * and the first row of photos right below it, so the month is named once.
 */
export async function settleMonth(app: App, scrollId: string) {
  await app.scroll(scrollId, 62);
  await app.wait(700);
}

/** One picture, at the README's path, once the window has stopped moving. */
export async function shot(app: App, name: string) {
  // A jump says where it landed in a toast that fades after a few seconds; the
  // README's pictures have none.
  await app.wait(5000);
  const path = `${SHOTS}/${name}`;
  await app.screenshot(path);
  console.log(`[visual] ${path}`);
}
