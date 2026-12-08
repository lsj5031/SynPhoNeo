// Thumbnail cache: the bytes of every tile, kept on this machine so a start after
// the first one asks the NAS for nothing.
//
// The key is what DSM itself uses to version a thumbnail — the unit id, the size
// and the row's `cache_key` (docs/api-probe.md): a new cache_key is a different
// thumbnail, so it is a different entry and the old one is never served.
//
// Two disks implement one interface: the app's data directory (production) and the
// app's key-value storage (the test runtime, which has no data directory). The
// same code path runs on both.

import { mkdir, readFile, readdir, rename, rmdir, stat, unlink, writeFile } from "fs/promises";
import process from "process";
import { Storage } from "nsh";
import type { PhotoItem, ThumbSize } from "./synology";

/** 2 GB unless nas.config.json says otherwise. */
export const DEFAULT_BUDGET_BYTES = 2 * 1024 ** 3;

/** A JPEG's first and last two bytes: a truncated file fails here, not in the decoder. */
const SOI = [0xff, 0xd8];
const EOI = [0xff, 0xd9];
const MIN_JPEG_BYTES = 128;

export interface CacheDisk {
  read(name: string): Promise<Uint8Array | null>;
  write(name: string, data: Uint8Array): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  remove(name: string): Promise<void>;
  list(): Promise<{ name: string; size: number }[]>;
  /**
   * Sets everything aside in one step, so clearing can be taken back: the whole
   * directory is renamed beside itself (same volume). `null` when this disk has no
   * directory to move, which is the app's fallback to a plain delete.
   */
  park?(): Promise<CacheParking | null>;
  /** Deletes what a previous run set aside and never finished with. */
  sweep?(): Promise<void>;
}

/** A cache that was set aside: put back where it was, or thrown away for good. */
export interface CacheParking {
  restore(): Promise<void>;
  discard(): Promise<void>;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function binaryFrom(data: Uint8Array): string {
  let out = "";
  for (let index = 0; index < data.length; index += 8192) {
    out += String.fromCharCode(...data.subarray(index, index + 8192));
  }
  return out;
}

/**
 * The app's key-value storage as a disk: the test runtime's only writable place.
 * Values are base64 (storage holds strings); it has a 5 MB ceiling, which is why
 * production uses the data directory instead.
 */
export function storageDisk(prefix = "thumb:"): CacheDisk {
  const keyOf = (name: string) => `${prefix}${name.replace(/\//g, ":")}`;
  // Set aside keys: the same storage, another prefix. The test runtime has no
  // directory to rename, so the move is a copy-and-remove here — the app's own
  // behaviour (size 0, undo, five seconds) is the same either way.
  const parkedPrefix = `${prefix.replace(/:$/, "")}-parked:`;
  const parkedKeyOf = (key: string) => `${parkedPrefix}${key.slice(prefix.length)}`;
  const parkedKeys = async (): Promise<string[]> =>
    (await Storage.keys()).filter((key) => key.startsWith(parkedPrefix));
  return {
    async read(name) {
      const value = await Storage.getItem(keyOf(name));
      if (value === null) return null;
      try {
        const raw = atob(value);
        const bytes = new Uint8Array(raw.length);
        for (let index = 0; index < raw.length; index++) bytes[index] = raw.charCodeAt(index);
        return bytes;
      } catch {
        return null;
      }
    },
    async write(name, data) {
      await Storage.setItem(keyOf(name), btoa(binaryFrom(data)));
    },
    async rename(from, to) {
      const value = await Storage.getItem(keyOf(from));
      if (value === null) return;
      await Storage.setItem(keyOf(to), value);
      await Storage.removeItem(keyOf(from));
    },
    async remove(name) {
      await Storage.removeItem(keyOf(name));
    },
    async list() {
      const keys = await Storage.keys();
      const out: { name: string; size: number }[] = [];
      for (const key of keys) {
        if (!key.startsWith(prefix)) continue;
        const value = await Storage.getItem(key);
        out.push({ name: key.slice(prefix.length).replace(/:/g, "/"), size: Math.floor(((value ?? "").length * 3) / 4) });
      }
      return out;
    },
    async park() {
      const keys = (await Storage.keys()).filter((key) => key.startsWith(prefix));
      const moved: string[] = [];
      for (const key of keys) {
        const value = await Storage.getItem(key);
        if (value === null) continue;
        await Storage.setItem(parkedKeyOf(key), value);
        moved.push(key);
      }
      for (const key of moved) await Storage.removeItem(key);
      return {
        async restore() {
          for (const key of moved) {
            const value = await Storage.getItem(parkedKeyOf(key));
            if (value === null) continue;
            await Storage.setItem(key, value);
            await Storage.removeItem(parkedKeyOf(key));
          }
        },
        async discard() {
          for (const key of await parkedKeys()) await Storage.removeItem(key);
        },
      };
    },
    async sweep() {
      for (const key of await parkedKeys()) await Storage.removeItem(key);
    },
  };
}

/** Deletes a directory and everything under it (this runtime has no `rm`). */
async function removeTree(path: string): Promise<void> {
  let entries: string[];
  try {
    entries = await readdir(path);
  } catch {
    return;
  }
  for (const entry of entries) {
    const child = `${path}/${entry}`;
    const info = await stat(child).catch(() => null);
    if (info === null) continue;
    if (info.isDirectory()) await removeTree(child);
    else await unlink(child).catch(() => {});
  }
  await rmdir(path).catch(() => {});
}

/** The app's data directory: temp file then rename, so a half-written tile never lands. */
export function fileDisk(root: string): CacheDisk {
  const pathOf = (name: string) => `${root}/${name}`;
  return {
    async read(name) {
      try {
        return new Uint8Array(await readFile(pathOf(name)));
      } catch {
        return null;
      }
    },
    async write(name, data) {
      const path = pathOf(name);
      const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
      await mkdir(path.slice(0, cut), { recursive: true });
      await writeFile(path, data);
    },
    async rename(from, to) {
      await rename(pathOf(from), pathOf(to));
    },
    async remove(name) {
      try {
        await unlink(pathOf(name));
      } catch {
        // Already gone.
      }
    },
    async park() {
      const aside = `${root}.clearing`;
      // A leftover from a run that never finished is not worth keeping.
      await removeTree(aside);
      try {
        await rename(root, aside);
      } catch (error) {
        // No directory yet (nothing was cached) is the same as an empty one.
        const exists = (await stat(root).catch(() => null)) !== null;
        if (exists) throw error;
        await mkdir(aside, { recursive: true });
      }
      return {
        async restore() {
          // Tiles fetched during these five seconds lose to the whole cache.
          await removeTree(root);
          await rename(aside, root);
        },
        async discard() {
          await removeTree(aside);
        },
      };
    },
    async sweep() {
      await removeTree(`${root}.clearing`);
    },
    async list() {
      const out: { name: string; size: number }[] = [];
      const walk = async (dir: string, prefix: string) => {
        let entries: string[];
        try {
          entries = await readdir(dir);
        } catch {
          return;
        }
        for (const entry of entries) {
          const path = `${dir}/${entry}`;
          const info = await stat(path).catch(() => null);
          if (info === null) continue;
          if (info.isDirectory()) await walk(path, `${prefix}${entry}/`);
          else out.push({ name: `${prefix}${entry}`, size: info.size });
        }
      };
      await walk(root, "");
      return out.filter((entry) => !entry.name.endsWith(".tmp") && entry.name !== INDEX_NAME);
    },
  };
}

const INDEX_NAME = "index.json";

/** A short, stable hash of the cache key: the file name stays readable and safe. */
function fnv(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/**
 * The entry name for a thumbnail: unit id, size, and a hash of DSM's `cache_key`
 * (which carries the version). Same tile, same name; a re-rendered photo on the NAS
 * gets a new one.
 */
export function thumbKey(item: PhotoItem, size: ThumbSize): string {
  const version = item.cacheKey === "" ? String(item.takenAt) : item.cacheKey;
  return `${item.unitId}-${size}-${fnv(version)}`;
}

/** Where an entry lives: two hex digits of the name as a shard directory. */
function entryPath(key: string): string {
  const shard = key.slice(-2);
  return `${shard}/${key}.jpg`;
}

/** The disk name of an entry (tests damage one on purpose). */
export function entryName(key: string): string {
  return entryPath(key);
}

interface IndexEntry {
  size: number;
  /** Last access, epoch ms: the LRU order. */
  at: number;
}

type Index = Record<string, IndexEntry>;

export type ThumbOrigin = "memory" | "disk" | "network" | "miss";

export interface ThumbStats {
  entries: number;
  bytes: number;
  memoryBytes: number;
  memoryEntries: number;
  hitsMemory: number;
  hitsDisk: number;
  misses: number;
  written: number;
  evicted: number;
  dropped: number;
  /** Requests waiting for a slot (filled in by the service that owns the queue). */
  pending?: number;
  active?: number;
  peakActive?: number;
}

export class ThumbCache {
  private index: Index = {};
  private readonly memory = new Map<string, Uint8Array>();
  private readonly loaded: Promise<void>;
  private protectedKeys = new Set<string>();
  private indexTimer: ReturnType<typeof setTimeout> | undefined;
  readonly counters: ThumbStats = {
    entries: 0,
    bytes: 0,
    memoryBytes: 0,
    memoryEntries: 0,
    hitsMemory: 0,
    hitsDisk: 0,
    misses: 0,
    written: 0,
    evicted: 0,
    dropped: 0,
  };

  constructor(
    private readonly disk: CacheDisk,
    private readonly budgetBytes: number = DEFAULT_BUDGET_BYTES,
    /** How many tiles stay decoded-ready in memory (a few screens). */
    private readonly memoryLimit = 320,
    private readonly now: () => number = Date.now,
  ) {
    this.loaded = this.loadIndex();
  }

  private async loadIndex(): Promise<void> {
    try {
      await this.readIndex();
    } catch {
      // A disk that cannot be read here is answered by fetching instead.
    }
  }

  /** Reads the index, rebuilding it when it is missing or unreadable. */
  private async readIndex(): Promise<void> {
    const raw = await this.disk.read(INDEX_NAME);
    if (raw !== null) {
      try {
        const parsed = JSON.parse(decoder.decode(raw)) as Index;
        if (parsed !== null && typeof parsed === "object") {
          for (const [key, entry] of Object.entries(parsed)) {
            if (typeof entry?.size === "number" && typeof entry?.at === "number") this.index[key] = entry;
          }
          return;
        }
      } catch {
        // A broken index is rebuilt from the files themselves.
      }
    }
    await this.rebuildIndex();
  }

  private async rebuildIndex(): Promise<void> {
    const files = await this.disk.list();
    this.index = {};
    for (const file of files) {
      const key = file.name.replace(/^.*\//, "").replace(/\.jpg$/, "");
      if (key === "" || !file.name.endsWith(".jpg")) continue;
      this.index[key] = { size: file.size, at: 0 };
    }
    await this.saveIndex().catch(() => {
      // Without an index the files still answer reads; the next write retries it.
    });
  }

  private async saveIndex(): Promise<void> {
    const text = JSON.stringify(this.index);
    const temp = `${INDEX_NAME}.tmp`;
    await this.disk.write(temp, encoder.encode(text));
    try {
      await this.disk.rename(temp, INDEX_NAME);
    } catch (error) {
      // The index is a convenience: a failed write leaves no half file behind and
      // the cache keeps working from what it has in memory.
      await this.disk.remove(temp).catch(() => {});
      throw error;
    }
  }

  /** Writes the index once per second at most: a fling touches many entries. */
  private scheduleIndex(): void {
    if (this.indexTimer !== undefined) return;
    this.indexTimer = setTimeout(() => {
      this.indexTimer = undefined;
      void this.saveIndex().catch(() => {
        // The index is a cache of the cache: losing it only costs an LRU order.
      });
    }, 1000);
  }

  async ready(): Promise<void> {
    await this.loaded;
  }

  /** Keeps the current screen (and its neighbours) out of reach of eviction. */
  setProtected(keys: Iterable<string>): void {
    this.protectedKeys = new Set(keys);
  }

  protectedCount(): number {
    return this.protectedKeys.size;
  }

  stats(): ThumbStats {
    let bytes = 0;
    let memoryBytes = 0;
    for (const entry of Object.values(this.index)) bytes += entry.size;
    for (const data of this.memory.values()) memoryBytes += data.byteLength;
    return {
      ...this.counters,
      entries: Object.keys(this.index).length,
      bytes,
      memoryBytes,
      memoryEntries: this.memory.size,
    };
  }

  /** The entry's bytes: memory first, then disk, else null (the caller fetches). */
  async get(key: string): Promise<Uint8Array | null> {
    await this.loaded;
    const held = this.memory.get(key);
    if (held !== undefined) {
      this.counters.hitsMemory += 1;
      this.memory.delete(key);
      this.memory.set(key, held);
      this.touch(key);
      return held;
    }
    const data = await this.disk.read(entryPath(key));
    if (data === null) {
      this.counters.misses += 1;
      return null;
    }
    if (!isJpeg(data)) {
      // A truncated or foreign file: drop it so the next read starts clean, and
      // let the caller fetch a good one.
      this.counters.dropped += 1;
      await this.forget(key);
      this.counters.misses += 1;
      return null;
    }
    this.counters.hitsDisk += 1;
    this.remember(key, data);
    this.touch(key);
    return data;
  }

  /** Stores bytes atomically (temp + rename) and evicts the oldest past the budget. */
  async put(key: string, data: Uint8Array): Promise<void> {
    await this.loaded;
    if (!isJpeg(data)) {
      this.counters.dropped += 1;
      return;
    }
    const name = entryPath(key);
    const temp = `${name}.tmp`;
    await this.disk.write(temp, data);
    try {
      await this.disk.rename(temp, name);
    } catch (error) {
      // Nothing half-written survives the failure: no final file, no temp file.
      await this.disk.remove(temp).catch(() => {});
      throw error;
    }
    this.index[key] = { size: data.byteLength, at: this.now() };
    this.counters.written += 1;
    this.remember(key, data);
    this.scheduleIndex();
    await this.evict();
  }

  private remember(key: string, data: Uint8Array): void {
    this.memory.set(key, data);
    while (this.memory.size > this.memoryLimit) {
      const oldest = this.memory.keys().next();
      if (oldest.done === true) break;
      if (this.protectedKeys.has(oldest.value) && this.memory.size <= this.memoryLimit + 64) break;
      this.memory.delete(oldest.value);
    }
  }

  private touch(key: string): void {
    const entry = this.index[key];
    if (entry === undefined) return;
    entry.at = this.now();
    this.scheduleIndex();
  }

  private async forget(key: string): Promise<void> {
    delete this.index[key];
    this.memory.delete(key);
    await this.disk.remove(entryPath(key)).catch(() => {});
    this.scheduleIndex();
  }

  /** Oldest first, never the screen's own tiles. */
  async evict(): Promise<void> {
    const keys = Object.keys(this.index);
    let total = keys.reduce((sum, key) => sum + this.index[key].size, 0);
    if (total <= this.budgetBytes) return;
    const order = keys.sort((a, b) => this.index[a].at - this.index[b].at);
    for (const key of order) {
      if (total <= this.budgetBytes) break;
      if (this.protectedKeys.has(key)) continue;
      total -= this.index[key].size;
      this.counters.evicted += 1;
      await this.forget(key);
    }
  }

  /**
   * Sets the whole cache aside and reports it empty at once. The bytes still exist
   * (a directory rename beside itself, so nothing is copied), which is what makes
   * `restore()` free: no thumbnail is fetched again. `null` means this disk cannot
   * be parked and the caller has to fall back to `clear()`.
   */
  async park(): Promise<CacheParking | null> {
    await this.loaded;
    if (this.disk.park === undefined) return null;
    let parking: CacheParking | null;
    try {
      parking = await this.disk.park();
    } catch (error) {
      console.log(`[thumbs] 缓存无法挪开，改为直接清空：${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
    if (parking === null) return null;
    // A pending index write belongs to the cache that just left.
    if (this.indexTimer !== undefined) {
      clearTimeout(this.indexTimer);
      this.indexTimer = undefined;
    }
    this.index = {};
    this.memory.clear();
    return {
      restore: async () => {
        await parking.restore();
        this.index = {};
        this.memory.clear();
        // The files are the truth after a move: rebuild the index from them rather
        // than trusting whichever index.json happened to be written in between.
        await this.rebuildIndex().catch(() => {});
      },
      discard: () => parking.discard(),
    };
  }

  /** Deletes a set-aside cache a previous run left behind (called once at start). */
  static async sweepDisk(disk: CacheDisk): Promise<boolean> {
    if (disk.sweep === undefined) return false;
    try {
      await disk.sweep();
      return true;
    } catch (error) {
      console.log(`[thumbs] 清理上次残留失败：${error instanceof Error ? error.message : String(error)}`);
      return false;
    }
  }

  /** Empties the cache; resolves with how many entries went. */
  async clear(): Promise<number> {
    await this.loaded;
    const keys = Object.keys(this.index);
    this.index = {};
    this.memory.clear();
    for (const key of keys) await this.disk.remove(entryPath(key)).catch(() => {});
    await this.saveIndex().catch(() => {});
    return keys.length;
  }

  /** The cache directory: `${dataDir}/cache`, or "" when there is none. */
  static directory(): string {
    const dir = process.dataDir ?? "";
    return dir === "" ? "" : `${dir}/cache`;
  }
}

/** A JPEG that starts and ends as one: what DSM sends, and what a partial write is not. */
export function isJpeg(data: Uint8Array): boolean {
  if (data.byteLength < MIN_JPEG_BYTES) return false;
  if (data[0] !== SOI[0] || data[1] !== SOI[1]) return false;
  return data[data.byteLength - 2] === EOI[0] && data[data.byteLength - 1] === EOI[1];
}

/** The disk the app uses: the data directory, or storage where there is none. */
export function cacheDiskFor(dir: string): CacheDisk {
  return dir === "" ? storageDisk() : fileDisk(dir);
}
