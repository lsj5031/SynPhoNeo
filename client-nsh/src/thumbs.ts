// Tiles on their way from the cache to an `<Image>`.
//
// A tile asks for a URL; the service answers from memory when it can, else reads
// the disk, else fetches once (one request per tile, however many tiles ask while
// it is in flight), stores it, and only then hands out an object URL. A cached
// tile therefore never touches the network, and the first screen of a second start
// paints from the disk.

import { thumbUrl, type PhotoItem, type ThumbSize } from "./synology";
import {
  cacheDiskFor,
  DEFAULT_BUDGET_BYTES,
  ThumbCache,
  thumbKey,
  type ThumbStats,
} from "./thumbcache";

/**
 * The app's one thumbnail service. The cache outlives a sign-out (it is this
 * machine's copies, not the session's), and the budget comes from the config.
 */
let shared: ThumbService | null = null;

export function sharedThumbs(config: { url: string; cacheBytes?: number }, sid: () => string): ThumbService {
  if (shared !== null) return shared;
  const dir = ThumbCache.directory();
  const cache = new ThumbCache(cacheDiskFor(dir), config.cacheBytes ?? DEFAULT_BUDGET_BYTES);
  shared = new ThumbService({ cache, load: fetchThumbBytes(() => config.url, sid) });
  return shared;
}

/** How a thumbnail's bytes arrive. Production fetches; a test may decode a stub. */
export type ThumbLoad = (item: PhotoItem, size: ThumbSize) => Promise<Uint8Array>;

export interface ThumbSource {
  url(item: PhotoItem, size: ThumbSize): string;
  /** Asks for these now (visible rows and their neighbours), protecting them from LRU. */
  want(items: PhotoItem[], size: ThumbSize): void;
  protect(items: PhotoItem[], size: ThumbSize): void;
  stats(): ThumbStats;
  clear(): Promise<number>;
}

/** `fetch` the thumbnail's URL and hand back its bytes, as DSM sends them. */
export function fetchThumbBytes(base: () => string, sid: () => string): ThumbLoad {
  return async (item, size) => {
    const startedAt = Date.now();
    const response = await fetch(thumbUrl(base(), sid(), item, size));
    if (!response.ok) throw new Error(`缩略图 HTTP ${response.status}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    // One line per tile that had to come off the NAS: a warm start prints none.
    console.log(`[thumb] net unit=${item.unitId} ${Date.now() - startedAt}ms ${bytes.byteLength}B`);
    return bytes;
  };
}

export interface ThumbServiceOptions {
  cache: ThumbCache;
  load: ThumbLoad;
  /** Object URLs kept alive: a few screens, plus the ones on screen. */
  urlLimit?: number;
  now?: () => number;
}

export class ThumbService implements ThumbSource {
  /** Set by the grid: a tile's URL became available, redraw. */
  notify: (() => void) | null = null;
  private readonly urls = new Map<string, string>();
  private readonly inflight = new Map<string, Promise<void>>();
  private readonly failed = new Map<string, number>();
  private readonly protectedKeys = new Set<string>();

  constructor(private readonly options: ThumbServiceOptions) {}

  get cache(): ThumbCache {
    return this.options.cache;
  }

  stats(): ThumbStats {
    return this.options.cache.stats();
  }

  /** The tile's source, or "" while it is not in memory yet. Never blocks. */
  url(item: PhotoItem, size: ThumbSize): string {
    return this.urls.get(thumbKey(item, size)) ?? "";
  }

  protect(items: PhotoItem[], size: ThumbSize): void {
    const keys: string[] = [];
    for (const item of items) keys.push(thumbKey(item, size));
    this.protectedKeys.clear();
    for (const key of keys) this.protectedKeys.add(key);
    this.options.cache.setProtected(keys);
  }

  want(items: PhotoItem[], size: ThumbSize): void {
    for (const item of items) {
      const key = thumbKey(item, size);
      if (this.urls.has(key) || this.inflight.has(key)) continue;
      const failedAt = this.failed.get(key);
      if (failedAt !== undefined && (this.options.now?.() ?? Date.now()) - failedAt < 60_000) continue;
      const load = this.ensure(item, size, key).catch(() => {
        // A tile that will not load stays a placeholder; it is retried later.
        this.failed.set(key, this.options.now?.() ?? Date.now());
      });
      this.inflight.set(key, load);
      void load.finally(() => this.inflight.delete(key));
    }
  }

  private async ensure(item: PhotoItem, size: ThumbSize, key: string): Promise<void> {
    const cached = await this.options.cache.get(key);
    if (cached !== null) {
      this.publish(key, cached);
      return;
    }
    const bytes = await this.options.load(item, size);
    await this.options.cache.put(key, bytes);
    this.publish(key, bytes);
  }

  private publish(key: string, bytes: Uint8Array): void {
    if (this.urls.has(key)) return;
    try {
      this.urls.set(key, URL.createObjectURL(new Blob([bytes], { type: "image/jpeg" })));
    } catch {
      // No object URLs here: the tile just stays empty rather than breaking.
      return;
    }
    this.trimUrls();
    this.notify?.();
  }

  /** Object URLs are not free: keep a few screens and let the rest go. */
  private trimUrls(): void {
    const limit = this.options.urlLimit ?? 1200;
    while (this.urls.size > limit) {
      const oldest = this.urls.keys().next();
      if (oldest.done === true) break;
      if (this.protectedKeys.has(oldest.value)) break;
      const url = this.urls.get(oldest.value);
      this.urls.delete(oldest.value);
      if (url !== undefined) URL.revokeObjectURL(url);
    }
  }

  /** Empties the disk cache and the memory in front of it; the screen refetches. */
  async clear(): Promise<number> {
    for (const url of this.urls.values()) URL.revokeObjectURL(url);
    this.urls.clear();
    this.inflight.clear();
    this.failed.clear();
    const removed = await this.options.cache.clear();
    this.notify?.();
    return removed;
  }
}
