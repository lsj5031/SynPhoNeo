// The cache itself: the key, hits, damaged files, the LRU, the atomic write, and
// one fetch per tile even when several asks arrive together.
import { expect, test } from "nsh/test";
import { entryName, ThumbCache, thumbKey } from "../src/thumbcache";
import { ThumbService } from "../src/thumbs";
import type { PhotoItem } from "../src/synology";
import { fakeJpeg } from "./fixtures/jpeg";
import { memoryCacheDisk } from "./fixtures/memory-cache-disk";

function item(index: number, cacheKey = `unit_${index}_1700000000`): PhotoItem {
  return {
    id: 800_000 + index,
    filename: `IMG_${String(index + 1).padStart(5, "0")}.jpg`,
    type: "photo",
    takenAt: 1_700_000_000 + index,
    unitId: 900_000 + index,
    cacheKey,
    ready: { sm: true, m: true, xl: true },
  };
}

test("the key is the unit, the size and DSM's cache_key", () => {
  const first = item(3);
  expect(thumbKey(first, "m")).toBe(thumbKey(item(3), "m"));
  // A re-rendered thumbnail on the NAS (a new cache_key) is a different entry.
  expect(thumbKey(first, "m")).not.toBe(thumbKey(item(3, "unit_3_1700009999"), "m"));
  // So is another size.
  expect(thumbKey(first, "m")).not.toBe(thumbKey(first, "xl"));
  expect(thumbKey(first, "m")).toContain("900003-m-");
});

test("a cached tile comes from memory the second time, not the disk", async () => {
  const disk = memoryCacheDisk();
  const cache = new ThumbCache(disk, 1_000_000);
  const key = thumbKey(item(1), "m");
  const bytes = fakeJpeg(900_001);

  await cache.put(key, bytes);
  const first = await cache.get(key);
  expect(first?.byteLength).toBe(bytes.byteLength);

  const readsAfterDisk = disk.counters.reads;
  const second = await cache.get(key);
  expect(second?.byteLength).toBe(bytes.byteLength);
  expect(disk.counters.reads).toBe(readsAfterDisk);
  expect(cache.stats().hitsMemory).toBe(2);
});

test("a truncated file is dropped, not served, and the app refetches it", async () => {
  const disk = memoryCacheDisk();
  const cache = new ThumbCache(disk, 1_000_000);
  const key = thumbKey(item(2), "m");
  const good = fakeJpeg(900_002);

  // Half a JPEG on disk, as an interrupted write from an older version would leave.
  disk.files.set(entryName(key), good.slice(0, 80));
  expect(await cache.get(key)).toBe(null);
  expect(disk.files.has(entryName(key))).toBe(false);
  expect(cache.stats().dropped).toBe(1);

  // Through the service: the tile is fetched again and the entry replaced.
  let loads = 0;
  const service = new ThumbService({
    cache,
    load: async () => {
      loads += 1;
      return good;
    },
  });
  service.want([item(2)], "m");
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(loads).toBe(1);
  expect(service.url(item(2), "m")).not.toBe("");
  expect(disk.files.get(entryName(key))?.byteLength).toBe(good.byteLength);
});

test("past the budget the oldest go first, and the screen's tiles do not", async () => {
  const disk = memoryCacheDisk();
  const tile = fakeJpeg(1).byteLength;
  const cache = new ThumbCache(disk, tile * 5);

  for (let index = 0; index < 10; index++) await cache.put(thumbKey(item(index), "m"), fakeJpeg(900_000 + index));
  expect(cache.stats().entries).toBe(5);
  expect(disk.files.has(entryName(thumbKey(item(0), "m")))).toBe(false);
  expect(disk.files.has(entryName(thumbKey(item(1), "m")))).toBe(false);
  expect(disk.files.has(entryName(thumbKey(item(9), "m")))).toBe(true);

  // What is on screen survives, even when it is the oldest.
  const visible = [item(9), item(8), item(7)];
  cache.setProtected(visible.map((photo) => thumbKey(photo, "m")));
  for (let index = 10; index < 15; index++) await cache.put(thumbKey(item(index), "m"), fakeJpeg(900_000 + index));
  expect(disk.files.has(entryName(thumbKey(item(9), "m")))).toBe(true);
  expect(cache.stats().evicted).toBeGreaterThan(0);
});

test("a write that fails half way leaves nothing behind", async () => {
  const disk = memoryCacheDisk();
  const cache = new ThumbCache(disk, 1_000_000);
  await cache.ready();
  const key = thumbKey(item(4), "m");
  disk.failRename = true;

  let refused = false;
  try {
    await cache.put(key, fakeJpeg(900_004));
  } catch {
    refused = true;
  }
  expect(refused).toBe(true);
  expect(disk.files.has(entryName(key))).toBe(false);
  expect([...disk.files.keys()].filter((name) => name.endsWith(".tmp"))).toEqual([]);
  expect(cache.stats().entries).toBe(0);
});

test("several tiles asking for one photo make one request", async () => {
  const disk = memoryCacheDisk();
  const cache = new ThumbCache(disk, 1_000_000);
  let loads = 0;
  const service = new ThumbService({
    cache,
    load: async () => {
      loads += 1;
      await new Promise((resolve) => setTimeout(resolve, 40));
      return fakeJpeg(900_005);
    },
  });

  service.want([item(5)], "m");
  service.want([item(5)], "m");
  service.want([item(5)], "m");
  await new Promise((resolve) => setTimeout(resolve, 120));

  expect(loads).toBe(1);
  expect(service.url(item(5), "m")).not.toBe("");
});

test("清缓存 empties the disk and the memory", async () => {
  const disk = memoryCacheDisk();
  const cache = new ThumbCache(disk, 1_000_000);
  const service = new ThumbService({ cache, load: async () => fakeJpeg(1) });

  for (let index = 0; index < 4; index++) await cache.put(thumbKey(item(index), "m"), fakeJpeg(900_000 + index));
  const removed = await service.clear();
  expect(removed).toBe(4);
  expect(cache.stats().entries).toBe(0);
  expect([...disk.files.keys()].filter((name) => name.endsWith(".jpg"))).toEqual([]);
});

test("a clear can be taken back: the cache steps aside and comes home", async () => {
  const disk = memoryCacheDisk();
  const cache = new ThumbCache(disk, 1_000_000);
  const key = thumbKey(item(7), "m");
  await cache.put(key, fakeJpeg(900_007));
  await cache.put(thumbKey(item(8), "m"), fakeJpeg(900_008));
  const before = cache.stats();

  let loads = 0;
  const service = new ThumbService({
    cache,
    load: async (photo) => {
      loads += 1;
      return fakeJpeg(photo.unitId);
    },
  });
  service.want([item(7)], "m");
  await new Promise((resolve) => setTimeout(resolve, 60));
  expect(service.url(item(7), "m")).not.toBe("");
  const loadsBefore = loads;

  const parking = await cache.park();
  expect(parking).not.toBe(null);
  // Empty the moment it is moved: what the settings sheet reads as the size.
  expect(cache.stats().entries).toBe(0);
  expect(cache.stats().bytes).toBe(0);
  expect(disk.parked.size).toBeGreaterThan(0);

  await parking?.restore();
  expect(cache.stats().entries).toBe(before.entries);
  expect(cache.stats().bytes).toBe(before.bytes);
  expect(await cache.get(key)).not.toBe(null);
  // Not one thumbnail was asked for again: the tile's URL never left.
  expect(loads).toBe(loadsBefore);
  expect(disk.parked.size).toBe(0);
});

test("a set-aside cache is thrown away when its five seconds are not used", async () => {
  const disk = memoryCacheDisk();
  const cache = new ThumbCache(disk, 1_000_000);
  await cache.put(thumbKey(item(9), "m"), fakeJpeg(900_009));

  const parking = await cache.park();
  expect(disk.parked.size).toBeGreaterThan(0);
  await parking?.discard();
  expect(disk.parked.size).toBe(0);
  expect(disk.files.size).toBe(0);
  expect(cache.stats().entries).toBe(0);
});

test("a leftover from a run that never finished is swept at start", async () => {
  const disk = memoryCacheDisk();
  disk.parked.set("aa/1.jpg", fakeJpeg(1));
  disk.parked.set("index.json", fakeJpeg(2));

  expect(await ThumbCache.sweepDisk(disk)).toBe(true);
  expect(disk.parked.size).toBe(0);
});

test("a scroll drops what it went past from the queue", async () => {
  const disk = memoryCacheDisk();
  const cache = new ThumbCache(disk, 1_000_000);
  const asked: number[] = [];
  const service = new ThumbService({
    cache,
    load: async (photo) => {
      asked.push(photo.unitId);
      await new Promise((resolve) => setTimeout(resolve, 30));
      return fakeJpeg(photo.unitId);
    },
  });

  // A screen's worth is asked for, then the screen moves on to just one photo.
  service.want(
    Array.from({ length: 60 }, (_, index) => item(100 + index)),
    "m",
    1,
  );
  service.retain([item(159)], "m");
  await new Promise((resolve) => setTimeout(resolve, 250));

  // Only what stayed in the window was fetched: the rest never left the queue.
  expect(asked.length).toBeLessThanOrEqual(9);
  expect(asked).toContain(900_159);
  // The eight already on the wire finish (a fetch cannot be cancelled here); the
  // ones still waiting behind them never go out.
  expect(asked).not.toContain(900_120);
  expect(asked).not.toContain(900_158);
  expect(service.pending()).toBe(0);
});
