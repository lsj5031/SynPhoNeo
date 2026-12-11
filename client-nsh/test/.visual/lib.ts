// The README's screenshots, taken by the app itself on the real library.
//
// This folder's name starts with a dot on purpose: `nsh test .` walks the app's
// test files and never enters a hidden folder, so the normal run stays headless
// and needs no NAS. `scripts/visual.sh` starts a signed-in window and drives it
// with `nsh test test/.visual/<flow>.test.tsx --attach`.
//
// The window is set to 962 x 670 points, the size of the hand shots: 1924 x 1340
// pixels at this machine's 2x scale.
import { open } from "nsh/test";
import { goAlbums } from "../fixtures/nav";

export type App = Awaited<ReturnType<typeof open>>;

/** Where the README reads them from; the working directory is `client-nsh`. */
export const SHOTS = "../docs/screenshots";

/** The album the README shows. */
export const ALBUM = "Sample Library";

/** The month the timeline picture shows: the hand shot's month, no faces in it. */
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
  // The window keeps its place between flows: a lightbox left open covers the
  // toolbar the next flow starts from.
  if (app.shows("id:viewer-image")) {
    await app.keyboard.press("escape");
    await app.waitUntil(() => !app.shows("id:viewer-image"), { timeout: 10_000 });
  }
  return app;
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
    await app.waitFor(`label:${ALBUM}`, { timeout: 60_000 });
    await app.press(`label:${ALBUM}`);
  }
  await app.waitFor("id:album-photos", { timeout: 60_000 });
}

/** One picture, at the README's path, once the window has stopped moving. */
export async function shot(app: App, name: string) {
  // A jump says where it landed in a toast that fades after a few seconds; the
  // hand shots have none.
  await app.wait(5000);
  const path = `${SHOTS}/${name}`;
  await app.screenshot(path);
  console.log(`[visual] ${path}`);
}
