// Drives one move, in real time, for `scripts/motion-capture.sh`: a window grab
// records the app while this test makes the move, and `scripts/motion_frames.py`
// turns the frames into a GIF in `docs/motion/`. Each move is a test of its own, so
// the script picks one with `--filter "motion: <name>"`.
//
//   nsh test test/motion-capture.test.tsx --target windows --filter "motion: lightbox-open"
//
// It is not part of `scripts/accept.sh`: the headless runner draws nothing.
import { open, test, type App } from "nsh/test";
import { dsmRoutes } from "./fixtures/dsm";
import { goAlbums } from "./fixtures/nav";

/** How long the test waits before it moves: the grab needs the window first. */
const LEAD_IN = 5000;
const VIEWPORT = { width: 1280, height: 860 };

/**
 * Says, on the clock the grabber writes down, when the move starts, so
 * `scripts/motion_frames.py` cuts exactly the frames of this move — not the app's
 * own first paints, not the pictures arriving behind it.
 */
function mark(name: string) {
  console.log(`[motion] at=${Date.now()} move=${name}`);
}

async function openApp(): Promise<App> {
  const instance = await open("../FixtureMotion.tsx", {
    network: dsmRoutes({ auth: "no-otp" }),
    ...VIEWPORT,
    platform: "windows",
  });
  await instance.waitFor("label:IMG_00001.jpg", { timeout: 60_000 });
  await instance.waitFor("id:tile-image", { timeout: 60_000 });
  // The first screen of pictures drawn, not just decoded.
  await instance.wait(1200);
  return instance;
}

/** The app with one photo open. */
async function openViewer(): Promise<App> {
  const instance = await openApp();
  await instance.press("label:IMG_00003.jpg");
  await instance.waitFor("id:viewer-zoom", { timeout: 20_000 });
  await instance.wait(900);
  return instance;
}

/** The album list, with a card in it. */
async function openAlbums(): Promise<App> {
  const instance = await openApp();
  await goAlbums(instance);
  await instance.waitFor("id:album-8", { timeout: 20_000 });
  return instance;
}

const MOVES: Record<string, () => Promise<void>> = {
  "lightbox-open": async () => {
    const app = await openApp();
    await app.wait(LEAD_IN);
    mark("lightbox-open");
    await app.press("label:IMG_00003.jpg");
    await app.wait(1400);
  },
  "lightbox-close": async () => {
    const app = await openViewer();
    await app.wait(LEAD_IN);
    mark("lightbox-close");
    // The window's × rather than Escape: it is the same close, and a press is a
    // press even when the machine's keyboard is not reachable.
    await app.press("label:关闭 (Esc)");
    await app.wait(1400);
  },
  "album-open": async () => {
    const app = await openAlbums();
    await app.wait(LEAD_IN);
    mark("album-open");
    await app.press("id:album-8");
    await app.wait(1800);
  },
  "album-back": async () => {
    const app = await openAlbums();
    await app.press("id:album-8");
    await app.waitFor("id:album-photos", { timeout: 20_000 });
    await app.wait(800);
    await app.wait(LEAD_IN);
    mark("album-back");
    // The back button, not Escape: a press reaches the app without the keyboard, so
    // the window can paint itself behind the person's work.
    await app.press("id:path-up");
    await app.wait(1400);
  },
  "month-panel": async () => {
    const app = await openApp();
    await app.wait(LEAD_IN);
    mark("month-panel");
    // Typing into the box is the panel: a press would focus the input instead.
    await app.type("id:month-jump", "2023");
    await app.wait(900);
    await app.type("id:month-jump", "-3");
    await app.wait(1200);
  },
  "month-jump": async () => {
    const app = await openApp();
    await app.type("id:month-jump", "2023-3");
    await app.wait(LEAD_IN);
    mark("month-jump");
    await app.submit("id:month-jump");
    await app.wait(1800);
  },
  "grid-chunk": async () => {
    const app = await openApp();
    await app.wait(LEAD_IN);
    mark("grid-chunk");
    await app.scroll("id:photo-grid", 2400);
    await app.wait(2800);
  },
  "scroll-grid": async () => {
    const app = await openApp();
    await app.wait(LEAD_IN);
    mark("scroll-grid");
    await app.scroll("id:photo-grid", 420);
    await app.wait(1600);
  },
  "scroll-axis": async () => {
    const app = await openApp();
    await app.wait(LEAD_IN);
    mark("scroll-axis");
    await app.hover("id:timeline-axis");
    await app.drag("id:timeline-axis", { y: 200 });
    await app.wait(1600);
  },
};

for (const [name, move] of Object.entries(MOVES)) {
  test(`motion: ${name}`, async () => {
    await move();
  });
}
