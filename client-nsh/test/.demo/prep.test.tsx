// Puts the window in the state the demo clip starts from, and says where its targets
// are: the recorder drives the real pointer, so it needs points, not test ids.
//
//   nsh run --target windows --port 8794
//   nsh test test/.demo/prep.test.tsx --attach=8794
//
// The points are in window points; the recorder adds the window's own corner.
import { test } from "nsh/test";
import { ALBUM, goAlbums, goTimeline, openLibrary } from "../.visual/lib";

function show(name: string, rect: { x: number; y: number; width: number; height: number } | null) {
  if (rect === null) {
    console.log(`[demo] rect ${name} none`);
    return;
  }
  console.log(
    `[demo] rect ${name} ${Math.round(rect.x)} ${Math.round(rect.y)} ${Math.round(rect.width)} ${Math.round(rect.height)}`,
  );
}

test("the window the clip starts from", async () => {
  const app = await openLibrary();
  // 1280 x 760: the whole window fits a 2560 x 1600 desktop at 200% scaling, and the
  // toolbar keeps its wide row (it turns compact under 1200 points).
  await app.setViewport(1280, 760);
  // The whole library, whatever the window was left on. `goTimeline` walks up out of
  // an album first; a popover that did not open gets another try.
  let reached = false;
  for (let attempt = 0; attempt < 3 && !reached; attempt++) {
    try {
      await goTimeline(app);
      reached = app.shows("id:photo-grid");
    } catch {
      await app.keyboard.press("escape").catch(() => undefined);
      await app.wait(600);
    }
  }
  if (!reached) throw new Error("prep: the library timeline is not reachable");
  console.log(`[demo] timeline ${app.shows("id:photo-grid")}`);

  // Nothing narrowed: a keyword or a filter left from an earlier run would start the
  // clip on an empty grid.
  for (const clear of ["id:empty-clear", "id:filter-clear"]) {
    if (app.shows(clear)) {
      await app.press(clear);
      await app.wait(1200);
    }
  }
  await app.waitFor("id:tile", { timeout: 90_000 });
  await app.wait(1500);

  const state = app.window("main").state();
  console.log(`[demo] content ${JSON.stringify(state?.contentBounds ?? null)}`);
  show("path", app.layout("id:path-open"));
  show("month", app.layout("id:month-jump"));
  show("tile", app.layout("id:tile >> nth=0"));
  show("grid", app.layout("id:photo-grid"));
  show("axis", app.layout("id:timeline-axis"));

  // The path popover: its search box, and the first row it lists once `2024` is typed.
if (!app.shows("id:path-popover")) await app.press("id:path-open");
  try {
    await app.waitUntil(() => app.shows("id:path-search"), { timeout: 15_000 });
  } catch {
    // A popover that did not open gets one more press.
    await app.press("id:path-open").catch(() => undefined);
    await app.waitUntil(() => app.shows("id:path-search"), { timeout: 10_000 }).catch(() => undefined);
  }
  show("path-search", app.layout("id:path-search"));
  // The album clip's first press: the list's own album row.
  show("path-albums", app.layout("id:path-albums"));
  if (app.shows("id:path-search")) {
    await app.type("id:path-search", "2024");
    await app.wait(700);
    const rows = app.texts().filter((text) => text.trim() === "2024");
    console.log(`[demo] rows2024 ${rows.length}`);
    const first = app.layout("id:path-popover");
    show("popover", first);
  } else {
    console.log(`[demo] popover ${app.shows("id:path-popover")} texts ${JSON.stringify(app.texts().slice(-8))}`);
  }
  // The popover must be away before `ready`: a click of the take would otherwise land
  // in its list and pick a folder, and the clip would start narrowed.
  for (let attempt = 0; attempt < 3 && app.shows("id:path-popover"); attempt++) {
    await app.keyboard.press("escape");
    await app.wait(400);
  }
  if (app.shows("id:path-popover")) throw new Error("prep: the path popover stays open");
  console.log(`[demo] clean narrowed=${app.shows("id:filter-clear")} up=${app.shows("id:path-up")}`);

  // The album clip's second press: the cover on the album list. The list takes a
  // moment to arrive and another to draw its covers, so it is looked at, not rushed,
  // and the window is back on the timeline before `ready`.
  await goAlbums(app);
  await app.waitFor(`id:album-grid >> label:${ALBUM}`, { timeout: 90_000 });
  await app.wait(2500);
  show("album-cover", app.layout(`id:album-grid >> label:${ALBUM}`));
  await goTimeline(app);
  await app.waitFor("id:tile", { timeout: 90_000 });
  await app.wait(1500);
  console.log(`[demo] back on the timeline ${app.shows("id:photo-grid")}`);
  console.log("[demo] ready");
}, 240_000);
