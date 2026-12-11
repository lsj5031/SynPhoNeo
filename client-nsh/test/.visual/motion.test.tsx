// One move of the app, frame by frame, on the held clock.
//
//   scripts/visual-motion.sh lightbox-open
//
// A test-opened window is the only one whose clock a test can hold, so this file
// runs with `--target windows` on the fixture service (real pictures, fixture
// data), not on the NAS: the README's stills come from the real library, the
// motion frames show the transition itself. Each move is a test of its own, so
// the script picks one with `--filter "motion: <name>"`.
import { open, test } from "nsh/test";
import { dsmRoutes } from "../fixtures/dsm";
import { goAlbums } from "../fixtures/nav";

/** 30 frames at 16 ms: half a second, longer than any of these moves. */
const FRAMES = 30;
const FRAME_MS = 16;
const OUT = "../docs/motion";

async function openApp() {
  const app = await open("../../FixtureMotion.tsx", {
    network: dsmRoutes({ auth: "no-otp" }),
    clock: {},
    width: 962,
    height: 670,
  });
  await app.waitFor("id:tile-image", { timeout: 120_000 });
  await app.setViewport(962, 670);
  await app.wait(600);
  return app;
}

/** One picture per display frame, numbered from 000, until the move has landed. */
async function capture(app: Awaited<ReturnType<typeof open>>, move: string) {
  const clock = app.clock;
  if (clock === null) throw new Error("motion: the window has no held clock");
  for (let index = 0; index < FRAMES; index++) {
    await clock.runFor(FRAME_MS);
    await app.screenshot(`${OUT}/${move}/frame-${String(index).padStart(3, "0")}.png`);
  }
  console.log(`[motion] ${move}: ${FRAMES} frames in ${OUT}/${move}`);
}

test("motion: lightbox-open", async () => {
  const app = await openApp();
  await app.press("label:IMG_00003.jpg");
  await capture(app, "lightbox-open");
}, 240_000);

test("motion: album-open", async () => {
  const app = await openApp();
  await goAlbums(app);
  await app.waitFor("id:album-8", { timeout: 60_000 });
  await app.press("id:album-8");
  await capture(app, "album-open");
}, 240_000);

test("motion: month-jump", async () => {
  const app = await openApp();
  await app.type("id:month-jump", "2023-3");
  await app.submit("id:month-jump");
  await capture(app, "month-jump");
}, 240_000);
