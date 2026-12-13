// Videos, as a user meets them: the grid's duration badge, the lightbox's player
// (the platform's own Video, fed the NAS's original), and the type filter's two
// numbers. The real library has 63 videos and 20,004 photos of 20,067 items
// (api-probe.md §11); the fixture spreads exactly that many out when asked.
import { expect, open, test } from "nsh/test";
import compact from "./fixtures/timeline-buckets-compact.json";
import { dsmRoutes } from "./fixtures/dsm";
import { openFilter } from "./fixtures/nav";

const VIEWPORT = { width: 2200, height: 1300 };
const PASSWORD = "fixture-password";

async function signIn(
  options: Parameters<typeof dsmRoutes>[0] = {},
  buckets = compact.months,
  total: number = compact.total,
) {
  const app = await open("../FixtureApp.tsx", {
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
  await app.waitUntil(() => app.texts().some((text) => text.includes("20,067 张")), { timeout: 30_000 });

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
  await app.waitUntil(() => app.texts().some((text) => text.includes("120 / 20,004 张")), { timeout: 30_000 });
  expect(app.count("id:tile-duration")).toBe(0);
  expect(bodies(app, "list_with_filter").at(-1)?.get("item_type")).toBe("[0]");
});

test("a video tile carries its length, a photo tile none", async () => {
  // 240 items, a video every 12th: 20 videos of 10 s each.
  const app = await signIn();
  await app.waitUntil(() => app.texts().includes("120 / 240 张"), { timeout: 20_000 });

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
  await app.waitUntil(() => app.texts().some((text) => text.includes("120 / 220 张")), { timeout: 20_000 });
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
