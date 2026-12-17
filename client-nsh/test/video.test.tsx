// Videos, as a user meets them: the grid's duration badge, the lightbox's player
// (the platform's own Video, fed the NAS's original), and the type filter's two
// numbers. The real library has 63 videos and 20,004 photos of 20,067 items
// (api-probe.md §11); the fixture spreads exactly that many out when asked.
import { expect, open, test } from "nsh/test";
import compact from "./fixtures/timeline-buckets-compact.json";
import { dsmRoutes } from "./fixtures/dsm";
import { openFilter } from "./fixtures/nav";
import { waitCount } from "./fixtures/counts";

const VIEWPORT = { width: 2200, height: 1300 };
const PASSWORD = "fixture-password";

async function signIn(
  options: Parameters<typeof dsmRoutes>[0] = {},
  buckets = compact.months,
  total: number = compact.total,
) {
  const app = await open("../FixtureApp.tsx", { clock: {},
    network: dsmRoutes({ auth: "no-otp", buckets, total, ...options }),
    ...VIEWPORT,
  });
  await app.waitFor("id:password-input", { timeout: 20_000 });
  await app.type("id:password-input", PASSWORD);
  await app.press("id:password-submit");
  await app.waitFor("id:tile", { timeout: 20_000 });
  return app;
}

function bodies(app: { requests: () => { body?: string | null }[] }, method: string): URLSearchParams[] {
  return app
    .requests()
    .filter((request) => (request.body ?? "").includes(method))
    .map((request) => new URLSearchParams(request.body ?? ""));
}

/** The tile labels on screen (`id:tile`'s `accessibilityLabel`), in tree order. */
function tileLabels(app: { accessibility: (selector?: string | null) => unknown }): string[] {
  const labels: string[] = [];
  const walk = (node: { label?: string | null; children?: unknown[] }) => {
    if (typeof node.label === "string" && /^(VID|IMG)_/.test(node.label)) labels.push(node.label);
    for (const child of node.children ?? []) walk(child as { label?: string | null; children?: unknown[] });
  };
  const root = app.accessibility() as { children?: unknown[] } | null;
  if (root !== null) walk(root);
  return labels;
}

test("the real library's 63 videos are videos, its 20,004 photos are photos", async () => {
  // The whole library: 20,067 items, of which 63 are videos (probed numbers).
  const app = await signIn({ videos: 63 }, undefined, 20_067);
  await waitCount(app, 20_067);

  await openFilter(app, "type");
  await app.waitFor("id:type-option-1", { timeout: 10_000 });
  await app.press("id:type-option-1");
  await app.waitUntil(() => app.texts().includes("63 / 63 张"), { timeout: 30_000 });

  // Every video item is recognised as one: a badge on each tile, and no tile
  // named IMG_ (the NAS names videos VID_…, photos IMG_…).
  const tiles = app.count("id:tile");
  expect(tiles).toBeGreaterThan(5);
  expect(app.count("id:tile-duration")).toBe(tiles);
  const shown = tileLabels(app);
  expect(shown.length).toBeGreaterThan(5);
  expect(shown.filter((label) => label.startsWith("VID_")).length).toBe(shown.length);
  expect(bodies(app, "list_with_filter").at(-1)?.get("item_type")).toBe("[1]");

  // The other half of the type facet: every photo, and none of them badged.
  await openFilter(app, "type");
  await app.waitFor("id:type-option-0", { timeout: 10_000 });
  await app.press("id:type-option-0");
  await waitCount(app, 20_004);
  expect(app.count("id:tile-duration")).toBe(0);
  expect(bodies(app, "list_with_filter").at(-1)?.get("item_type")).toBe("[0]");
});

test("a video tile carries its length, a photo tile none", async () => {
  // 240 items, a video every 12th: 20 videos of 10 s each.
  const app = await signIn();
  await waitCount(app, 240);

  await openFilter(app, "type");
  await app.waitFor("id:type-option-1", { timeout: 10_000 });
  await app.press("id:type-option-1");
  await app.waitUntil(() => app.texts().includes("20 / 20 张"), { timeout: 20_000 });

  // Every video tile has the badge, and the badge shows the NAS's length.
  const videos = app.count("id:tile");
  expect(videos).toBeGreaterThan(5);
  expect(app.count("id:tile-duration")).toBe(videos);
  expect(app.texts()).toContain("0:10");

  // Photos have no badge at all.
  await openFilter(app, "type");
  await app.waitFor("id:type-option-0", { timeout: 10_000 });
  await app.press("id:type-option-0");
  await waitCount(app, 220);
  expect(app.count("id:tile")).toBeGreaterThan(5);
  expect(app.count("id:tile-duration")).toBe(0);
});

test("the lightbox plays a video in the platform's own player", async () => {
  const app = await signIn();
  await openFilter(app, "type");
  await app.waitFor("id:type-option-1", { timeout: 10_000 });
  await app.press("id:type-option-1");
  await app.waitUntil(() => app.texts().includes("20 / 20 张"), { timeout: 20_000 });

  await app.press("id:tile >> nth=0");
  await app.waitFor("id:video-player", { timeout: 10_000 });
  expect([
    app.count("id:video-controls"),
    app.count("id:video-play"),
    app.count("id:video-player"),
    app.count("id:video-progress"),
    app.count("id:video-mute"),
  ]).toEqual([1, 1, 1, 1, 1]);
  // Paused at the start: no autoplay, and the length comes from the row.
  expect(app.texts()).toContain("0:00 / 0:10");
  // The transport is icons now: its name, not a text node, says which way it is.
  expect(app.count("label:播放")).toBe(1);
  // How far in: a bar and the time, and the two jumps the app sends the player.
  await app.press("id:video-forward");
  await app.waitUntil(() => app.texts().includes("0:10 / 0:10"), { timeout: 5_000 });
  await app.press("id:video-back");
  await app.waitUntil(() => app.texts().includes("0:00 / 0:10"), { timeout: 5_000 });
  // How loud: one press mutes, another brings the sound back.
  await app.press("id:video-mute");
  await app.waitUntil(() => app.count("label:取消静音") === 1, { timeout: 5_000 });
  await app.press("id:video-mute");
  await app.waitUntil(() => app.count("label:静音") === 1, { timeout: 5_000 });

  // The command the app sends is the player's state: pressing play makes it play.
  await app.press("id:video-play");
  await app.waitUntil(() => app.count("label:暂停") === 1, { timeout: 5_000 });
  expect(app.accessibility("id:video-play")?.pressed).toBe("true");

  await app.press("id:video-play");
  await app.waitUntil(() => app.count("label:播放") === 1, { timeout: 5_000 });
  expect(app.accessibility("id:video-play")?.pressed).toBe("false");
});

test("a video's original opens in the system's player rather than being downloaded", async () => {
  const app = await signIn();
  await openFilter(app, "type");
  await app.waitFor("id:type-option-1", { timeout: 10_000 });
  await app.press("id:type-option-1");
  await app.waitUntil(() => app.texts().includes("20 / 20 张"), { timeout: 20_000 });

  await app.press("id:tile >> nth=0");
  await app.waitFor("id:video-player", { timeout: 10_000 });
  await app.press("id:open-original");
  await app.waitUntil(() => app.openedUrls().length === 1, { timeout: 10_000 });

  const opened = app.openedUrls()[0] ?? "";
  expect(opened).toContain("SYNO.Foto.Download");
  expect(opened).toContain("unit_id=");
  // Handed to the system, never fetched into the app (no download in the log).
  expect(app.requests().filter((request) => request.url.includes("SYNO.Foto.Download")).length).toBe(0);
});

/** Opens the first video of the type-filtered grid (20 videos, one every 12th item). */
async function firstVideo() {
  const app = await signIn();
  await openFilter(app, "type");
  await app.waitFor("id:type-option-1", { timeout: 10_000 });
  await app.press("id:type-option-1");
  await app.waitUntil(() => app.texts().includes("20 / 20 张"), { timeout: 20_000 });
  await app.press("id:tile >> nth=0");
  await app.waitFor("id:video-player", { timeout: 10_000 });
  return app;
}

async function play(app: Awaited<ReturnType<typeof firstVideo>>) {
  await app.press("id:video-play");
  await app.waitUntil(() => app.count("label:暂停") === 1, { timeout: 5_000 });
  expect(app.accessibility("id:video-play")?.pressed).toBe("true");
}

test("关闭灯箱时视频在退出动画结束前就暂停", async () => {
  const app = await firstVideo();
  await play(app);

  // Hold the clock so the exit move cannot finish inside the press itself: the
  // lightbox and its player are still on screen right after the press...
  app.clock!.pause();
  await app.press("id:viewer-close");
  expect(app.shows("id:video-player")).toBe(true);
  expect(app.count("id:viewer-label")).toBe(1);
  // ...and the video is already paused, not only once that journey ends.
  expect(app.count("label:播放")).toBe(1);
  expect(app.accessibility("id:video-play")?.pressed).toBe("false");

  // Let the move finish: the player goes with the lightbox and the grid is back.
  await app.clock!.runFor(400);
  await app.waitUntil(() => !app.shows("id:video-player"), { timeout: 10_000 });
  expect(app.shows("id:photo-grid")).toBe(true);
  app.clock!.resume();
});

test("翻到下一张照片时视频暂停，回来时也从起点暂停", async () => {
  // Unfiltered: the 7th item is a video and the one after it is a photo.
  const app = await signIn();
  await app.waitFor("label:VID_00007.mp4", { timeout: 20_000 });
  await app.press("label:VID_00007.mp4");
  await app.waitFor("id:video-player", { timeout: 10_000 });
  await play(app);

  await app.press("id:viewer-next");
  await app.waitFor("id:viewer-zoom", { timeout: 10_000 });
  expect(app.shows("id:video-player")).toBe(false);

  await app.press("id:viewer-prev");
  await app.waitFor("id:video-player", { timeout: 10_000 });
  await app.waitUntil(() => app.count("label:播放") === 1, { timeout: 5_000 });
  expect(app.accessibility("id:video-play")?.pressed).toBe("false");
  expect(app.texts()).toContain("0:00 / 0:10");
});

test("翻到下一个视频时它也暂停并从起点开始", async () => {
  const app = await firstVideo();
  await play(app);

  await app.press("id:viewer-next");
  await app.waitUntil(() => app.texts().includes("2 / 20"), { timeout: 5_000 });
  expect(app.shows("id:video-player")).toBe(true);
  await app.waitUntil(() => app.count("label:播放") === 1, { timeout: 5_000 });
  expect(app.accessibility("id:video-play")?.pressed).toBe("false");
  expect(app.texts()).toContain("0:00 / 0:10");
});

test("窗口失去焦点或进入后台时视频立即暂停", async () => {
  const app = await firstVideo();
  await play(app);

  // Another window or app takes the focus.
  await app.setLifecycle("inactive");
  await app.waitUntil(() => app.count("label:播放") === 1, { timeout: 5_000 });
  expect(app.accessibility("id:video-play")?.pressed).toBe("false");

  // Coming back to the front does not start it again by itself.
  await app.setLifecycle("active");
  await app.clock!.runFor(200);
  expect(app.count("label:播放")).toBe(1);
  expect(app.accessibility("id:video-play")?.pressed).toBe("false");

  // Hidden, minimized or in the background: paused too.
  await play(app);
  await app.setLifecycle("background");
  await app.waitUntil(() => app.count("label:播放") === 1, { timeout: 5_000 });
  expect(app.accessibility("id:video-play")?.pressed).toBe("false");
  await app.setLifecycle("active");
});

test("视频不显示缩放控件，缩放键对它无效；照片仍有缩放组", async () => {
  const app = await signIn();
  await app.waitFor("label:VID_00007.mp4", { timeout: 20_000 });
  await app.press("label:VID_00007.mp4");
  await app.waitFor("id:video-player", { timeout: 10_000 });
  // No zoom group and no zoom surface while a video is what shows.
  expect(app.count("id:zoom-stepper")).toBe(0);
  expect(app.count("id:zoom-in")).toBe(0);
  expect(app.count("id:zoom-out")).toBe(0);
  expect(app.count("id:zoom-fit")).toBe(0);
  expect(app.count("id:zoom-actual")).toBe(0);
  expect(app.shows("id:viewer-zoom")).toBe(false);
  expect(app.count("id:video-controls")).toBe(1);

  // The zoom keys do nothing on a video.
  await app.keyboard.press("plus");
  await app.keyboard.press("plus");
  await app.keyboard.press("minus");
  await app.keyboard.press("0");
  await app.clock!.runFor(150);
  expect(app.count("id:zoom-level")).toBe(0);
  expect(app.count("id:zoom-stepper")).toBe(0);

  // The next item is a photo: its zoom group is there and still works.
  await app.press("id:viewer-next");
  await app.waitFor("id:viewer-zoom", { timeout: 10_000 });
  await app.waitFor("id:zoom-stepper", { timeout: 10_000 });
  await app.keyboard.press("plus");
  await app.waitUntil(() => app.texts().includes("150%"), { timeout: 10_000 });
});
