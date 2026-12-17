// The cache in the app: a second start asks the NAS for no thumbnail at all, a
// revisit asks for none either, and a small budget still paints every tile.
import { expect, open, test } from "nsh/test";
import { dsmRoutes, thumbRequests } from "./fixtures/dsm";
import { instrument } from "./fixtures/network";
import { THUMB_CONCURRENCY } from "../src/thumbs";

const VIEWPORT = { width: 1280, height: 860 };

function cacheState(app: { texts: () => string[] }): Record<string, number> {
  const text = app.texts().find((entry) => entry.startsWith("entries=")) ?? "";
  const out: Record<string, number> = {};
  for (const part of text.split(" ")) {
    const [key, value] = part.split("=");
    if (key !== undefined && value !== undefined && Number.isFinite(Number(value))) out[key] = Number(value);
  }
  return out;
}

test("a second start fetches no thumbnails: the first one's files are there", async () => {
  const cold = await open("../FixtureCache.tsx", { clock: {},
    network: dsmRoutes({ auth: "no-otp" }),
    ...VIEWPORT,
  });
  await cold.waitFor("id:tile", { timeout: 20_000 });
  // The first screen has to come from the NAS: at least a row of tiles.
  await cold.waitUntil(() => thumbRequests(cold.requests()).length >= 6, { timeout: 20_000 });
  const coldFetches = thumbRequests(cold.requests()).length;
  expect(coldFetches).toBeGreaterThan(5);

  // What the first run cached, handed to the second as its storage.
  const storage = cold.storage();
  const cached = Object.keys(storage).filter((key) => key.startsWith("thumb:") && key.endsWith(".jpg"));
  expect(cached.length).toBeGreaterThan(5);

  const warm = await open("../FixtureCache.tsx", { clock: {},
    network: dsmRoutes({ auth: "no-otp" }),
    storage,
    ...VIEWPORT,
  });
  await warm.waitFor("id:tile", { timeout: 20_000 });
  // The tiles the first run cached now come off the disk…
  await warm.waitUntil(() => (cacheState(warm).disk ?? 0) >= 6, { timeout: 20_000 });
  // …and the network saw nothing for them.
  expect(thumbRequests(warm.requests())).toEqual([]);
  // Hit means painted: no tile sits on its placeholder afterwards.
  expect(warm.count("id:tile-loading")).toBe(0);
});

test("scrolling past 200 photos and back asks for nothing twice", async () => {
  // Two 6,000 pt drags at the platform's 10 pt a frame: minutes of wall clock is
  // not what this checks, so it gets more than the default 30 s.

  const app = await open("../FixtureCache.tsx", { clock: {},
    network: dsmRoutes({ auth: "no-otp" }),
    ...VIEWPORT,
  });
  await app.waitFor("id:tile", { timeout: 20_000 });
  await app.waitUntil(() => thumbRequests(app.requests()).length >= 6, { timeout: 20_000 });
  const atTop = thumbRequests(app.requests()).length;

  // Down past a page and a half of photos.
  await app.scroll("id:photo-grid", 7000);
  await app.waitFor("id:tile", { timeout: 20_000 });
  await app.waitUntil(() => thumbRequests(app.requests()).length > atTop, { timeout: 20_000 });
  const afterDown = thumbRequests(app.requests()).length;
  expect(afterDown).toBeGreaterThan(atTop);

  // Back to the top: every tile it passed was cached on the way down.
  await app.scroll("id:photo-grid", -7000);
  await app.clock!.runFor(600);
  expect(thumbRequests(app.requests()).length).toBe(afterDown);
  expect(app.count("id:tile")).toBeGreaterThan(0);
}, 120_000);

test("清空缓存 says 撤销, and taking it back asks the NAS for nothing", async () => {
  const app = await open("../FixtureCacheSmall.tsx", { clock: {},
    network: dsmRoutes({ auth: "no-otp" }),
    ...VIEWPORT,
  });
  await app.waitFor("id:tile", { timeout: 20_000 });
  await app.waitUntil(() => (cacheState(app).entries ?? 0) >= 5, { timeout: 20_000 });
  const before = thumbRequests(app.requests()).length;

  // Clearing the cache moved into 设置 (rule 2): it is not a daily action.
  await app.press("id:settings-open");
  await app.waitFor("id:setting-cache-clear", { timeout: 20_000 });
  await app.press("id:setting-cache-clear");
  // The one line the user sees, and the size reading zero at once.
  await app.waitUntil(() => app.texts().includes("已清空缓存"), { timeout: 20_000 });
  expect(app.texts()).toContain("撤销");
  await app.waitUntil(() => (cacheState(app).entries ?? -1) === 0, { timeout: 10_000 });
  await app.press("id:settings-close");

  // Taken back inside the five seconds: the size comes home…
  await app.press("id:toast-undo");
  await app.waitUntil(() => (cacheState(app).entries ?? 0) > 0, { timeout: 10_000 });
  // …the tiles never left (no placeholder), and nothing was fetched again.
  expect(app.count("id:tile-loading")).toBe(0);
  expect(thumbRequests(app.requests()).length).toBe(before);
  expect(app.texts()).not.toContain("登录已过期，请重新输入密码");
}, 60_000);

test("five seconds later the set-aside cache is deleted", async () => {
  const app = await open("../FixtureCacheSmall.tsx", { clock: {},
    network: dsmRoutes({ auth: "no-otp" }),
    ...VIEWPORT,
  });
  await app.waitFor("id:tile", { timeout: 20_000 });
  await app.waitUntil(() => (cacheState(app).entries ?? 0) >= 5, { timeout: 20_000 });

  await app.press("id:settings-open");
  await app.waitFor("id:setting-cache-clear", { timeout: 20_000 });
  await app.press("id:setting-cache-clear");
  await app.waitUntil(() => app.texts().includes("已清空缓存"), { timeout: 20_000 });
  await app.press("id:settings-close");

  // Set aside first…
  const parked = () => Object.keys(app.storage()).filter((key) => key.startsWith("thumb-parked:"));
  expect(parked().length).toBeGreaterThan(0);

  // …and gone once the toast has run out (the toast's own five seconds).
  await app.waitUntil(() => parked().length === 0, { timeout: 15_000 });
  expect(cacheState(app).entries ?? -1).toBe(0);
}, 60_000);

test("a set-aside cache left by an earlier run is swept at the next start", async () => {
  // What a quit in the middle of those five seconds leaves on disk.
  const storage: Record<string, string> = {
    "thumb-parked:900001-m-abc01234.jpg": "AAAA",
    "thumb-parked:index.json": "e30=",
  };
  const app = await open("../FixtureCache.tsx", { clock: {},
    network: dsmRoutes({ auth: "no-otp" }),
    storage,
    ...VIEWPORT,
  });
  await app.waitFor("id:tile", { timeout: 20_000 });

  await app.waitUntil(
    () => Object.keys(app.storage()).every((key) => !key.startsWith("thumb-parked:")),
    { timeout: 10_000 },
  );
  expect(Object.keys(app.storage()).filter((key) => key.startsWith("thumb-parked:"))).toEqual([]);
}, 60_000);

test("signing out keeps the cache: the photos are this machine's", async () => {
  const app = await open("../FixtureCache.tsx", { clock: {},
    network: dsmRoutes({ auth: "no-otp" }),
    ...VIEWPORT,
  });
  await app.waitFor("id:tile", { timeout: 20_000 });
  await app.waitUntil(() => (cacheState(app).entries ?? 0) > 0, { timeout: 20_000 });
  const entries = cacheState(app).entries ?? 0;
  expect(entries).toBeGreaterThan(0);

  await app.press("id:switch-account");
  await app.waitFor("id:password-input", { timeout: 20_000 });
  await app.clock!.runFor(300);
  // Nothing was thrown away with the session. Not one entry fewer: a thumbnail
  // the screen had already asked for may still land while the login shows.
  expect(cacheState(app).entries ?? 0).toBeGreaterThanOrEqual(entries);
});

test("at most the measured eight thumbnails are in flight", async () => {
  const network = instrument(dsmRoutes({ auth: "no-otp" }), { thumbMs: 40 });
  const app = await open("../FixtureCache.tsx", { clock: {},
    network: network.routes,
    ...VIEWPORT,
  });
  await app.waitFor("id:tile", { timeout: 20_000 });
  await app.waitUntil(() => network.stats.thumbs >= 20, { timeout: 20_000 });
  await app.waitUntil(() => {
    const state = cacheState(app);
    return (state.entries ?? 0) >= 20 && (state.pending ?? 0) === 0;
  }, { timeout: 20_000 });
  // The client's own count of slots in use: the stub answers one request at a
  // time, so its in-flight number cannot show the pool.
  const state = cacheState(app);
  expect(state.maxactive ?? 0).toBeLessThanOrEqual(THUMB_CONCURRENCY);
  // …and it does use it (a serial loader would show 1).
  expect(state.maxactive ?? 0).toBeGreaterThanOrEqual(4);
  // The stub agrees nothing ever overlapped past the limit either.
  expect(network.stats.peak).toBeLessThanOrEqual(THUMB_CONCURRENCY);
}, 60_000);

test("a fast scroll drops the prefetches it went past", async () => {
  // Slower than the whole drag (600 frames at 16 ms), so the queue would back up
  // if nothing were dropped.
  const network = instrument(dsmRoutes({ auth: "no-otp" }), { thumbMs: 20_000 });
  const app = await open("../FixtureCache.tsx", { clock: {},
    network: network.routes,
    ...VIEWPORT,
  });
  await app.waitFor("id:tile", { timeout: 20_000 });
  const before = network.stats.thumbs;

  // Past roughly 35 rows: about 210 photos go by.
  await app.scroll("id:photo-grid", 6000);
  await app.clock!.runFor(1000);
  const fetched = network.stats.thumbs - before;
  const pending = cacheState(app);
  console.log(`[test] thumbs fetched while scrolling past ~210 photos: ${fetched}, queue peak ${pending.maxpending}`);

  // The queue never grew into the hundreds: it holds a window, not the 210 photos
  // the scroll went past.
  expect(pending.maxpending ?? 0).toBeLessThanOrEqual(60);
  // The scroll passes ~210 photos. The drag's frames let aborted slots refill, so the
  // count is deterministic and still under every photo the scroll went past.
  expect(fetched).toBeLessThan(200);
  // And the screen it stopped on is painted. A hosted runner decodes the queue it
  // kept far slower than a desktop, so it gets 60 s instead of the desktop 20 s.
  await app.waitUntil(() => app.count("id:tile-image") > 0, { timeout: 60_000 });
}, 180_000);
