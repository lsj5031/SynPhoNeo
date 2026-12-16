// The README's and the UI review's screenshots, taken by the app itself on the real
// library.
//
// This folder's name starts with a dot on purpose: `nsh test .` walks the app's
// test files and never enters a hidden folder, so the normal run stays headless
// and needs no NAS. `scripts/visual.sh` starts a signed-in window and drives it
// with `nsh test test/.visual/<flow>.test.tsx --attach`.
//
// Two window sizes: the window's default 1280 x 860 points (`NN-name.png`) and its
// minimum 960 x 640 points (`NN-name-narrow.png`). The compact toolbar starts under
// 1200 points of width, so the two sizes show both toolbar layouts.
import { open } from "nsh/test";

export type App = Awaited<ReturnType<typeof open>>;

/** Where the README reads them from; the working directory is `client-nsh`. */
export const SHOTS = "../docs/screenshots";

/** The album the README shows. */
export const ALBUM = "Sample Library";

/** The month the timeline picture shows: no faces in it. */
export const TIMELINE_MONTH = "2026-09";

export const NORMAL = { width: 1280, height: 860 };
export const NARROW = { width: 960, height: 640 };

/**
 * The window the visual run drives: a development session signed in as SynPhoNeo
 * on the real NAS. It says plainly when there is none, and takes no picture.
 */
/**
 * Puts every overlay away with presses, not keys: an attached window hears the
 * pointer even when it does not hold the keyboard, and a focused text field keeps
 * the global Escape binding from firing. Order is top layer first.
 */
export async function dismiss(app: App) {
  const layers: Array<[string, string]> = [
    ["id:viewer-label", "label:关闭 (Esc)"],
    ["id:settings-sheet", "id:settings-close"],
    ["id:help-sheet", "id:help-close"],
    ["id:command-palette", "id:command-backdrop"],
    ["id:sort-menu", "id:sort-backdrop"],
    ["id:month-list", "id:month-backdrop"],
    ["id:path-popover", "id:path-backdrop"],
    ["id:folder-panel", "id:folder-backdrop"],
    ["id:toolbar-more-menu", "id:toolbar-more"],
    ["id:filter-menu", "id:filter-open"],
  ];
  for (let pass = 0; pass < 4; pass++) {
    let acted = false;
    for (const [shown, closer] of layers) {
      if (!app.shows(shown)) continue;
      try {
        await app.press(closer);
        acted = true;
        await app.wait(250);
      } catch {
        // A backdrop that cannot be pressed is left to the next closer.
      }
      break;
    }
    if (!acted) break;
  }
  if (app.shows("id:viewer-label") || app.shows("id:viewer-image")) {
    try {
      await app.press("label:关闭 (Esc)");
      await app.waitUntil(() => !app.shows("id:viewer-label"), { timeout: 15_000 });
      await app.wait(500);
    } catch {
      // The close is pressed again by the caller if the lightbox stays up.
    }
  }
}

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
    // The album list draws no chevron of its own, only the back arrow: both count.
    await app.waitUntil(() => app.shows("id:path-open") || app.shows("id:path-up"), { timeout: 90_000 });
  } catch {
    console.log(
      "[visual] the window is not signed in to the NAS: no path bar, so no library. " +
        "Sign in as SynPhoNeo in the window `nsh run --target windows` opened, then run again.",
    );
    throw new Error("visual: no signed-in library; no screenshot was taken");
  }
  await app.setViewport(NORMAL.width, NORMAL.height);
  // The window keeps its place and density between flows: close what is left
  // open and go back to the default demo density (medium).
  await dismiss(app);
  if (app.shows("id:density-medium")) {
    await app.press("id:density-medium");
    await app.wait(250);
  }
  await app.wait(250);
  return app;
}

/** Any fresh window (a fixture NAS or a seeded config), at the default size. */
export async function openFixtureWindow(): Promise<App> {
  const app = await open("../../App.tsx");
  await app.setViewport(NORMAL.width, NORMAL.height);
  return app;
}

/** A first-run window: no config yet, so the address form is the first screen. */
export async function openFirstRun(): Promise<App> {
  const app = await open("../../App.tsx");
  await app.waitFor("id:setup-url", { timeout: 60_000 });
  await app.setViewport(NORMAL.width, NORMAL.height);
  return app;
}

/**
 * Goes to a place through the list under the path, as a person does. Presses only: an
 * attached window hears the pointer even when another app holds the keyboard.
 */
/** Opens the command palette through its menu entry, not a keyboard shortcut. */
export async function openCommandPalette(app: App) {
  await dismiss(app);
  await app.wait(250);
  // A closing backdrop can still be fading when the press arrives: press the
  // menu button again if the first one did not open it.
  for (let attempt = 0; attempt < 3 && !app.shows("id:toolbar-more-menu"); attempt++) {
    if (app.shows("id:command-palette")) {
      await app.press("id:command-backdrop");
      await app.wait(300);
    }
    await app.press("id:toolbar-more");
    await app.wait(450);
  }
  await app.waitFor("id:toolbar-more-menu", { timeout: 15_000 });
  await app.wait(250);
  await app.press("id:more-palette");
  await app.waitFor("id:command-palette", { timeout: 15_000 });
  await app.wait(300);
}

/** Opens the place list under the path, from any place and any overlay state. */
export async function openPlaces(app: App) {
  if (app.shows("id:path-popover")) return;
  // The album list has no chevron: from it, the back arrow reaches the library.
  for (let up = 0; up < 3 && !app.shows("id:path-open") && app.shows("id:path-up"); up++) {
    await app.press("id:path-up");
    await app.wait(500);
  }
  await app.waitFor("id:path-open", { timeout: 15_000 });
  await app.press("id:path-open");
  await app.wait(350);
  // A press that toggled it closed (an already-open list) is pressed again.
  if (!app.shows("id:path-popover")) await app.press("id:path-open");
  await app.waitFor("id:path-popover", { timeout: 15_000 });
}

async function pathGo(app: App, row: string) {
  await dismiss(app);
  await openPlaces(app);
  // The list is rebuilt as the albums and folders arrive: let it settle, then press.
  await app.waitFor(row, { timeout: 15_000 });
  await app.wait(700);
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await app.press(row);
    } catch {
      // The list may still be rebuilding; wait and press the row again.
    }
    await app.wait(450);
    if (!app.shows("id:path-popover")) {
      await app.wait(200);
      return;
    }
  }
  await app.waitUntil(() => !app.shows("id:path-popover"), { timeout: 10_000 });
  await app.wait(200);
}

/** The whole library, by date. */
export async function goTimeline(app: App) {
  await pathGo(app, "id:path-all");
}

/** The album list. */
export async function goAlbums(app: App) {
  await pathGo(app, "id:path-albums");
}

/** The month box: typed, then Enter takes the first month it lists. */
export async function jumpTo(app: App, month: string) {
  // Paste focuses the box and replaces its selected text in one step: no
  // clear/type pair that can lose the keyboard when the window is not active.
  await app.paste("id:month-jump", { text: month });
  // Pick the month from its list with the pointer: it closes the box on every
  // window, where Enter can be lost to keyboard focus. No month row means a
  // nothing-matched state, which submits the text as typed.
  const row = `id:month-list >> text:${monthLabel(month)}`;
  try {
    await app.waitFor(row, { timeout: 5_000 });
    await app.press(row);
  } catch {
    await app.submit("id:month-jump");
  }
  await app.waitUntil(() => !app.shows("id:month-list"), { timeout: 10_000 });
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
    await app.waitFor(`id:album-grid >> label:${ALBUM}`, { timeout: 60_000 });
    await app.press(`id:album-grid >> label:${ALBUM}`);
  }
  await app.waitFor("id:album-photos", { timeout: 60_000 });
}

/** The album list, with its covers drawn. */
export async function openAlbumList(app: App) {
  const showing = app.shows("id:album-grid");
  if (!showing) await goAlbums(app);
  await app.waitFor(`id:album-grid >> label:${ALBUM}`, { timeout: 60_000 });
  // A cover exists before its bytes do: a picture taken now would be an empty box.
  await app.wait(7000);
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
 * month's own header both show. Scrolling one header height (the bar is that
 * height) puts the header under the bar and the first row of photos right below
 * it, so the month is named once and no photo is cut.
 */
export async function settleMonth(app: App, scrollId: string) {
  const by = app.layout("id:album-sticky-month")?.height ?? 34;
  await app.scroll(scrollId, by);
  await app.wait(700);
}

/** `2026-09` as the month headers write it: `2026 年 9 月`. */
export function monthLabel(month: string): string {
  const [year, m] = month.split("-");
  return `${year} 年 ${Number(m)} 月`;
}

/** The timeline at one month, its first row right under the sticky bar. */
export async function timelineAt(app: App, month: string) {
  await goTimeline(app);
  await app.waitFor("id:photo-grid", { timeout: 60_000 });
  await jumpTo(app, month);
  await waitForMonth(app, monthLabel(month));
  await settleMonth(app, "id:photo-grid");
}

/**
 * The timeline at one month with the jump toast already gone: for an overlay that
 * is opened on top of the grid and photographed after the resize.
 */
export async function quietAtMonth(app: App, month: string) {
  // Already at the month on the timeline: no second jump across the NAS is needed.
  // The header writes the month as `2026 年 9 月`, not `2026-09`.
  const texts = app.texts();
  const onTimeline = texts.includes("全部照片") && !texts.some((text) => text.includes("相册 ›"));
  const atMonth = onTimeline && texts.includes(monthLabel(month));
  const toastShowing = texts.some((text) => text.startsWith("已跳到"));
  if (atMonth) {
    if (toastShowing) await app.wait(5200);
    else await app.wait(300);
    return;
  }
  await timelineAt(app, month);
  await app.wait(5200);
}

/** The album at one month, its first row right under the sticky bar. */
export async function albumAt(app: App, month: string) {
  await openAlbum(app);
  await jumpTo(app, month);
  await waitForMonth(app, monthLabel(month));
}

/**
 * Empties the search box after its keyword was cleared: a word stays in the box
 * (and the box stays open) until it is erased and the focus moves on. Ctrl+F puts
 * the keyboard in the box; Ctrl+A, Backspace and Tab empty it and leave it.
 */
export async function clearSearchWord(app: App) {
  if (!app.shows("id:keyword-input")) return;
  if (app.value("id:keyword-input") !== "") {
    await app.clear("id:keyword-input");
    await app.wait(200);
  }
  // Press a neutral toolbar control: it blurs the empty box (which folds back into
  // the magnifier), then the same control closes the menu it opened. Pointer presses
  // work even when the attached window does not hold the keyboard focus.
  const control = app.shows("id:filter-open") ? "id:filter-open" : "id:toolbar-more";
  for (let attempt = 0; attempt < 3 && app.shows("id:keyword-input"); attempt++) {
    await app.press(control);
    await app.wait(200);
  }
  if (app.shows("id:filter-menu") || app.shows("id:toolbar-more-menu")) {
    await app.press(control);
    await app.wait(200);
  }
}

/**
 * Drops any filter or keyword the previous run left behind, so a flow starts from
 * the whole library. The toast it shows is waited out: the next picture has none.
 */
export async function clearConditions(app: App) {
  if (app.shows("id:filter-clear")) {
    await app.press("id:filter-clear");
    await app.wait(5600);
  } else {
    // One condition has no 清空 in the bar: its own chip × or the path's date ×
    // clears it, and that also leaves the undo toast to wait out.
    let cleared = false;
    for (const id of ["chip-camera", "chip-lens", "chip-type", "chip-tags"]) {
      if (app.shows(`id:${id}`)) {
        await app.press(`id:${id}`);
        cleared = true;
        break;
      }
    }
    if (!cleared && app.shows("id:path-date-clear")) {
      await app.press("id:path-date-clear");
      cleared = true;
    }
    if (cleared) await app.wait(5600);
  }
  await clearSearchWord(app);
}

/** Types the fixture password and signs in, leaving 记住密码 off so nothing is
 * written to the machine's real keychain. Returns after the press. */
export async function loginMock(app: App, options?: { remember?: boolean }) {
  await app.waitFor("id:password-input", { timeout: 45_000 });
  await app.type("id:password-input", "demo-password");
  if (options?.remember !== true && app.shows("id:remember-password")) {
    await app.press("id:remember-password");
    await app.wait(150);
  }
  await app.press("id:password-submit");
}

/** Signs in on the fixture NAS and waits for the library's first tiles. */
export async function enterMockLibrary(app: App) {
  await loginMock(app);
  await app.waitFor("id:photo-grid", { timeout: 45_000 });
  await app.waitFor("id:tile-image", { timeout: 45_000 });
  await app.wait(800);
}

/** Waits until the grid behind an overlay/menu has real tiles again. */
export async function waitTiles(app: App) {
  await app.waitFor("id:tile-image", { timeout: 45_000 });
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

/** One picture at one window size, after a fixed settle. */
export async function shotAt(app: App, name: string, size: { width: number; height: number }, settleMs = 1200) {
  await app.setViewport(size.width, size.height);
  await app.wait(400);
  await app.wait(settleMs);
  const path = `${SHOTS}/${name}`;
  await app.screenshot(path);
  console.log(`[visual] ${path}`);
}

/**
 * The same state at both window sizes: the default size as `NN-name.png`, the
 * minimum size as `NN-name-narrow.png`. `prepare` runs after each resize, for a
 * state that depends on the layout (a month jump, a scroll position).
 */
export async function shotPair(
  app: App,
  name: string,
  prepare?: () => Promise<void>,
  settleMs = 1500,
) {
  // The grid repaints after a resize; keep the old frame from being caught mid-layout.
  for (const [suffix, size] of [["", NORMAL], ["-narrow", NARROW]] as const) {
    await app.setViewport(size.width, size.height);
    await app.wait(400);
    if (prepare !== undefined) await prepare();
    await app.wait(settleMs);
    const path = `${SHOTS}/${name}${suffix}.png`;
    await app.screenshot(path);
    console.log(`[visual] ${path}`);
  }
  await app.setViewport(NORMAL.width, NORMAL.height);
  await app.wait(400);
}

/** A press that leaves a menu or panel closed whether it was open or not. */
export async function closeIfShown(app: App, testID: string) {
  if (app.shows(`id:${testID}`)) {
    await app.press(`id:${testID}`);
    await app.wait(300);
  }
}

/** Closes any open layer with pointer presses (never relies on keyboard focus). */
export async function escape(app: App) {
  await dismiss(app);
  await app.wait(150);
}
