// Tiles on their way from the cache to an `<Image>`.
//
// A tile asks for a URL; the service answers from memory when it can, else reads
// the disk, else fetches once (one request per tile, however many tiles ask while
// it is in flight), stores it, and only then hands out an object URL. A cached
// tile therefore never touches the network, and the first screen of a second start
// paints from the disk.

import {
  runBeforeDeadline,
  THUMB_TIMEOUT_MS,
  thumbUrl,
  type PhotoItem,
  type ThumbSize,
} from "./synology";
import {
  cacheDiskFor,
  DEFAULT_BUDGET_BYTES,
  ThumbCache,
  thumbKey,
  type CacheParking,
  type ThumbStats,
} from "./thumbcache";

/**
 * The app's one thumbnail service. The cache outlives a sign-out (it is this
 * machine's copies, not the session's), and the budget comes from the config.
 */
let shared: ThumbService | null = null;
/** The address the shared service fetches from; another one starts a new service. */
let sharedUrl = "";

export function sharedThumbs(config: { url: string; cacheBytes?: number }, sid: () => string): ThumbService {
  // The same NAS keeps its service (the sid is read on every fetch, so a login
  // after a sign-out needs nothing here). Another address needs its own: the
  // bytes come from `config.url`, which a service holds for good.
  if (shared !== null && sharedUrl === config.url) return shared;
  sharedUrl = config.url;
  const dir = ThumbCache.directory();
  const cache = new ThumbCache(cacheDiskFor(dir), config.cacheBytes ?? DEFAULT_BUDGET_BYTES);
  shared = new ThumbService({ cache, load: fetchThumbBytes(() => config.url, sid) });
  return shared;
}

/**
 * How a thumbnail's bytes arrive. Production fetches; a test may decode a stub. The
 * signal ends the request when the tile leaves the screen, so its slot frees at once.
 */
export type ThumbLoad = (item: PhotoItem, size: ThumbSize, signal?: AbortSignal) => Promise<Uint8Array>;

/**
 * Where one thumbnail is: here (`ready`), on the wire (`loading`), refused
 * (`failed`, with why), or not asked for yet (`idle`). The fullscreen viewer says
 * which of these it is instead of drawing an empty box.
 */
export type ThumbState = "ready" | "loading" | "failed" | "idle";

export interface ThumbSource {
  url(item: PhotoItem, size: ThumbSize): string;
  /**
   * Asks for these: `0` for what the user can see (front of the queue), `1` for
   * what is only a screen ahead (worth doing, never in front of the screen).
   */
  want(items: PhotoItem[], size: ThumbSize, priority?: 0 | 1): void;
  /**
   * Drops everything waiting that is no longer in the window: a fast scroll goes
   * past hundreds of photos, and their queued requests are not worth sending.
   */
  retain(items: PhotoItem[], size: ThumbSize): void;
  /** Requests waiting for a slot (running ones are not counted). */
  pending(): number;
  protect(items: PhotoItem[], size: ThumbSize): void;
  stats(): ThumbStats;
  clear(): Promise<number>;
  /** Sets the whole cache aside so a clear can be undone; `null` when it cannot. */
  park(): Promise<CacheParking | null>;
}

/** Deletes what a previous run set aside for a five-second undo it never finished. */
export async function sweepThumbCache(): Promise<void> {
  await ThumbCache.sweepDisk(cacheDiskFor(ThumbCache.directory()));
}

/**
 * How many thumbnail requests may be in flight at once. Measured on the NAS
 * (2026-12-08, docs/perf.md §10): the same 42 tiles at each level took 1.94 s at
 * 1, 0.89 s at 4, 0.91 s at 8 and 1.03 s at 16, with the per-tile median rising
 * from 78 ms to 381 ms. Past 8 the NAS just queues, so 8 is where the curve knees
 * — and an 8-tile first row arrives in one wave.
 */
export const THUMB_CONCURRENCY = 8;

/**
 * `fetch` the thumbnail's URL and hand back its bytes, as DSM sends them. A NAS that
 * stops answering fails the tile at the deadline, so the viewer shows its reason and
 * its retry instead of a spinner for ever.
 */
export function fetchThumbBytes(
  base: () => string,
  sid: () => string,
  timeoutMs: number = THUMB_TIMEOUT_MS,
): ThumbLoad {
  return async (item, size, cancel) =>
    runBeforeDeadline(
      async (signal) => {
        const response = await fetch(thumbUrl(base(), sid(), item, size), { signal });
        if (!response.ok) throw new Error(`NAS 返回了错误（${response.status}）`);
        return new Uint8Array(await response.arrayBuffer());
      },
      timeoutMs,
      () => new Error("缩略图请求超时：NAS 没有响应"),
      cancel,
    );
}

export interface ThumbServiceOptions {
  cache: ThumbCache;
  load: ThumbLoad;
  /** Object URLs kept alive: a few screens, plus the ones on screen. */
  urlLimit?: number;
  /** In-flight requests allowed at once (default: `THUMB_CONCURRENCY`). */
  limit?: number;
  now?: () => number;
}

export class ThumbService implements ThumbSource {
  /** Set by the grid: a tile's URL became available, redraw. */
  notify: (() => void) | null = null;
  private readonly urls = new Map<string, string>();
  /** What each slot is doing: its priority, its size, and the switch that ends it. */
  private readonly inflight = new Map<
    string,
    { item: PhotoItem; size: ThumbSize; priority: 0 | 1; controller: AbortController }
  >();
  /**
   * Prefetches stopped to make room for the screen. They go back to the queue at their
   * own priority, so no tile is left waiting on a placeholder for ever.
   */
  private readonly again = new Set<string>();
  private readonly failed = new Map<string, number>();
  private   readonly protectedKeys = new Set<string>();
  /** Why a request failed, by key: the viewer shows it instead of a black frame. */
  private readonly failures = new Map<string, string>();
  /** Waiting requests, in the order they will go: visible first, then prefetch. */
  private readonly queue = new Map<string, { item: PhotoItem; size: ThumbSize; priority: 0 | 1 }>();
  private active = 0;
  /** The most requests that were ever in flight at once (what the tests assert). */
  peakActive = 0;

  constructor(private readonly options: ThumbServiceOptions) {}

  get cache(): ThumbCache {
    return this.options.cache;
  }

  stats(): ThumbStats {
    return { ...this.options.cache.stats(), pending: this.queue.size, active: this.active, peakActive: this.peakActive };
  }

  /**
   * The whole cache steps aside for a moment (see `ThumbCache.park`). The object
   * URLs already handed to tiles stay valid, so an undo paints without a request.
   */
  park(): Promise<CacheParking | null> {
    return this.options.cache.park();
  }

  /** The tile's source, or "" while it is not in memory yet. Never blocks. */
  url(item: PhotoItem, size: ThumbSize): string {
    return this.urls.get(thumbKey(item, size)) ?? "";
  }

  /** Where this thumbnail is; the lightbox draws a spinner, then an error, from it. */
  state(item: PhotoItem, size: ThumbSize): ThumbState {
    const key = thumbKey(item, size);
    if (this.urls.has(key)) return "ready";
    if (this.failures.has(key)) return "failed";
    if (this.inflight.has(key) || this.queue.has(key)) return "loading";
    return "idle";
  }

  /** Why the last attempt failed ("" when it did not): the OS's or DSM's own words. */
  failure(item: PhotoItem, size: ThumbSize): string {
    return this.failures.get(thumbKey(item, size)) ?? "";
  }

  /** Drops a failure so the next `want` tries again (a retry button). */
  retry(item: PhotoItem, size: ThumbSize): void {
    const key = thumbKey(item, size);
    this.failures.delete(key);
    this.failed.delete(key);
  }

  protect(items: PhotoItem[], size: ThumbSize): void {
    const keys: string[] = [];
    for (const item of items) keys.push(thumbKey(item, size));
    this.protectedKeys.clear();
    for (const key of keys) this.protectedKeys.add(key);
    this.options.cache.setProtected(keys);
  }

  want(items: PhotoItem[], size: ThumbSize, priority: 0 | 1 = 0): void {
    let waiting = 0;
    for (const item of items) {
      const key = thumbKey(item, size);
      if (this.urls.has(key) || this.inflight.has(key)) continue;
      const failedAt = this.failed.get(key);
      if (failedAt !== undefined && (this.options.now?.() ?? Date.now()) - failedAt < 60_000) continue;
      const queued = this.queue.get(key);
      // A photo that scrolled into view jumps ahead of the prefetch queue.
      if (queued !== undefined && queued.priority <= priority) continue;
      this.queue.set(key, { item, size, priority });
      if (priority === 0) waiting += 1;
    }
    // The screen comes first: a slot a prefetch is holding goes to it now.
    if (priority === 0) this.handOver(waiting);
    this.pump();
  }

  /**
   * Frees slots for work on screen by stopping prefetches: their bytes are for a tile
   * nobody is looking at. Each key goes back to the queue at the prefetch's own
   * priority, to be read after the screen has what it needs.
   */
  private handOver(waiting: number): void {
    const limit = this.options.limit ?? THUMB_CONCURRENCY;
    let free = limit - this.active;
    if (waiting <= 0 || free >= waiting) return;
    for (const [key, running] of this.inflight) {
      if (free >= waiting) return;
      if (running.priority !== 1) continue;
      this.again.add(key);
      free += 1;
      running.controller.abort();
    }
  }

  /**
   * Whatever is queued but no longer in the window goes — the visible row that
   * scrolled away included, since it is not visible any more.
   */
  retain(items: PhotoItem[], size: ThumbSize): void {
    const keep = new Set(items.map((item) => thumbKey(item, size)));
    for (const key of [...this.queue.keys()]) {
      if (!keep.has(key)) this.queue.delete(key);
    }
    // A request for a tile the window has left is not worth a slot either: it holds
    // one the screen's own tiles are waiting for.
    for (const [key, running] of this.inflight) {
      if (running.size !== size || keep.has(key)) continue;
      running.controller.abort();
    }
  }

  pending(): number {
    return this.queue.size;
  }

  private pump(): void {
    const limit = this.options.limit ?? THUMB_CONCURRENCY;
    while (this.active < limit) {
      let chosen: [string, { item: PhotoItem; size: ThumbSize; priority: 0 | 1 }] | null = null;
      for (const entry of this.queue) {
        if (chosen === null || entry[1].priority < chosen[1].priority) chosen = entry;
        if (chosen[1].priority === 0) break;
      }
      if (chosen === null) return;
      const [key, entry] = chosen;
      this.queue.delete(key);
      const controller = new AbortController();
      this.active += 1;
      if (this.active > this.peakActive) this.peakActive = this.active;
      const load = this.ensure(entry.item, entry.size, key, controller.signal)
        .catch((error: unknown) => {
          // Stopped for the screen, or left behind by it: not a failure to show, and
          // not a wait that ends in `tile-broken`.
          if (controller.signal.aborted) return;
          // A tile that will not load says so (the grid draws `tile-broken`) instead of
          // looking like a wait that never ends; it is retried later.
          this.failed.set(key, this.options.now?.() ?? Date.now());
          this.failures.set(key, error instanceof Error ? error.message : String(error));
          this.notify?.();
        })
        .finally(() => {
          this.active -= 1;
          this.inflight.delete(key);
          // A prefetch that stepped aside for the screen waits its turn again.
          if (this.again.delete(key)) this.queue.set(key, { item: entry.item, size: entry.size, priority: 1 });
          this.pump();
        });
      this.inflight.set(key, {
        item: entry.item,
        size: entry.size,
        priority: entry.priority,
        controller,
      });
    }
  }

  private async ensure(item: PhotoItem, size: ThumbSize, key: string, signal: AbortSignal): Promise<void> {
    const cached = await this.options.cache.get(key);
    if (cached !== null) {
      this.publish(key, cached);
      return;
    }
    const bytes = await this.options.load(item, size, signal);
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
    this.failures.clear();
    this.queue.clear();
    const removed = await this.options.cache.clear();
    this.notify?.();
    return removed;
  }
}
