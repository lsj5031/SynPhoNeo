// The loading layer's order: the screen comes first, and work for a tile the window
// has left stops. A thumbnails' bytes arrive here through a loader this test holds,
// so the queue's decisions are seen without a NAS or a clock.
import { expect, test } from "nsh/test";
import type { PhotoItem, ThumbSize } from "../src/synology";
import { ThumbCache, type CacheDisk } from "../src/thumbcache";
import { ThumbService } from "../src/thumbs";

/** A disk in memory: no file system, no waits. */
function memoryDisk(): CacheDisk {
  const files = new Map<string, Uint8Array>();
  return {
    async read(name) {
      return files.get(name) ?? null;
    },
    async write(name, data) {
      files.set(name, data);
    },
    async rename(from, to) {
      const data = files.get(from);
      if (data === undefined) return;
      files.set(to, data);
      files.delete(from);
    },
    async remove(name) {
      files.delete(name);
    },
    async list() {
      return [...files.keys()].map((name) => ({ name, size: files.get(name)?.byteLength ?? 0 }));
    },
  };
}

const bytes = (fill: number) => {
  const out = new Uint8Array(200);
  out[0] = 0xff;
  out[1] = 0xd8;
  out.fill(fill, 2, 198);
  out[198] = 0xff;
  out[199] = 0xd9;
  return out;
};

function item(index: number): PhotoItem {
  return {
    id: index,
    filename: `P${index}.jpg`,
    type: "photo",
    takenAt: 1_700_000_000 + index,
    unitId: 5000 + index,
    cacheKey: `key-${index}`,
    ready: { sm: true, m: true, xl: true },
  };
}

/** A loader every test holds open: a tile starts only when the test lets it. */
function held() {
  const started: { index: number; size: ThumbSize; release: () => void; stop: () => void }[] = [];
  const load = (photo: PhotoItem, size: ThumbSize, signal?: AbortSignal) =>
    new Promise<Uint8Array>((resolve, reject) => {
      const index = photo.id;
      started.push({
        index,
        size,
        release: () => resolve(bytes(index)),
        stop: () => reject(new Error("aborted")),
      });
      signal?.addEventListener("abort", () => reject(new Error("aborted")));
    });
  return { load, started };
}

function service(load: (photo: PhotoItem, size: ThumbSize, signal?: AbortSignal) => Promise<Uint8Array>, limit: number) {
  const cache = new ThumbCache(memoryDisk(), 1_000_000, 400);
  return new ThumbService({ cache, load, limit });
}

/** Lets the pending promise chain settle: no timer, no wall clock. */
async function tick(): Promise<void> {
  for (let round = 0; round < 20; round++) await Promise.resolve();
}

test("the screen takes its slots back from a prefetch", async () => {
  const { load, started } = held();
  const thumbs = service(load, 2);

  // Two prefetches fill the two slots: a screen one ahead, nothing visible yet.
  thumbs.want([item(1), item(2)], "m", 1);
  await tick();
  expect(started.map((entry) => entry.index)).toEqual([1, 2]);
  expect(thumbs.stats().active).toBe(2);

  // A photo now on screen: it must not wait for the prefetches.
  thumbs.want([item(3)], "m", 0);
  await tick();
  expect(started.map((entry) => entry.index)).toContain(3);
  expect(thumbs.stats().active).toBe(2);

  // The photo on screen is the one whose bytes arrive; the stopped prefetch is read
  // again afterwards, so its tile is not left waiting for ever.
  started.find((entry) => entry.index === 3)?.release();
  await tick();
  expect(thumbs.url(item(3), "m")).not.toBe("");
  expect(thumbs.pending() + (thumbs.stats().active ?? 0)).toBeGreaterThan(0);
});

test("a tile the window has left stops asking", async () => {
  const { load, started } = held();
  const thumbs = service(load, 1);

  thumbs.want([item(7)], "m", 1);
  await tick();
  expect(started.map((entry) => entry.index)).toEqual([7]);
  expect(thumbs.state(item(7), "m")).toBe("loading");

  // The window moved: this tile is not in it any more.
  thumbs.retain([item(8)], "m");
  await tick();

  // The request ended, the slot is free, and the tile is idle rather than stuck.
  expect(thumbs.stats().active).toBe(0);
  expect(thumbs.state(item(7), "m")).toBe("idle");
  expect(thumbs.pending()).toBe(0);
});

test("a tile the screen wants is not left on its placeholder when a prefetch is stopped", async () => {
  const { load } = held();
  const thumbs = service(load, 1);

  // The prefetch holds the only slot, then the same photo comes on screen.
  thumbs.want([item(4)], "m", 1);
  thumbs.want([item(4)], "m", 0);
  await tick();

  // Still waiting for its bytes, still asked for: the tile says loading, not idle.
  expect(thumbs.state(item(4), "m")).toBe("loading");
  expect(thumbs.pending() + (thumbs.stats().active ?? 0)).toBe(1);
});
