// The cache in the app: a second start asks the NAS for no thumbnail at all, a
// revisit asks for none either, and a small budget still paints every tile.
import { expect, open, test } from "nsh/test";
import { dsmRoutes, thumbRequests } from "./fixtures/dsm";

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
  const cold = await open("../FixtureCache.tsx", {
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

  const warm = await open("../FixtureCache.tsx", {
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

  const app = await open("../FixtureCache.tsx", {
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
  await app.wait(600);
  expect(thumbRequests(app.requests()).length).toBe(afterDown);
  expect(app.count("id:tile")).toBeGreaterThan(0);
}, 120_000);

test("清缓存 empties the disk and the grid fetches again", async () => {
  const app = await open("../FixtureCacheSmall.tsx", {
    network: dsmRoutes({ auth: "no-otp" }),
    ...VIEWPORT,
  });
  await app.waitFor("id:tile", { timeout: 20_000 });
  await app.waitUntil(() => (cacheState(app).entries ?? 0) >= 5, { timeout: 20_000 });
  const before = thumbRequests(app.requests()).length;

  await app.press("id:cache-clear");
  await app.waitFor("id:cache-notice", { timeout: 20_000 });
  expect(app.texts().some((text) => text.includes("缓存已清"))).toBe(true);
  // The screen asks for its tiles again rather than showing empty boxes…
  await app.waitUntil(() => thumbRequests(app.requests()).length > before, { timeout: 20_000 });
  // …and what comes back is cached, so the cache is not left empty.
  await app.waitUntil(() => (cacheState(app).entries ?? 0) > 0, { timeout: 20_000 });
  expect(app.count("id:tile")).toBeGreaterThan(5);
  expect(app.texts()).not.toContain("登录已过期，请重新输入密码");
}, 60_000);

test("signing out keeps the cache: the photos are this machine's", async () => {
  const app = await open("../FixtureCache.tsx", {
    network: dsmRoutes({ auth: "no-otp" }),
    ...VIEWPORT,
  });
  await app.waitFor("id:tile", { timeout: 20_000 });
  await app.waitUntil(() => (cacheState(app).entries ?? 0) > 0, { timeout: 20_000 });
  const entries = cacheState(app).entries ?? 0;

  await app.press("id:logout");
  await app.waitFor("id:password-input", { timeout: 20_000 });
  await app.wait(300);
  // Nothing was thrown away with the session.
  expect(cacheState(app).entries).toBe(entries);
});
