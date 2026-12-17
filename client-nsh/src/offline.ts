// The last view on disk, for a start when the NAS cannot be reached.
//
// Months and facets already survive a restart, but neither holds a photo row, so a
// cold start without a network used to leave the grid with nothing it could draw.
// This store keeps the pages around the saved anchor, the month sections they belong
// to, and the album list / open album's first pages beside months.json. It holds no
// sid, did, password or address: the same address + account hash names it, and a
// file naming another identity is dropped and rebuilt.

import process from "process";

import { fileDisk, type TextDisk } from "./remember";
import { isSortKey, type SortKey } from "./sort";
import type { AlbumNode, PhotoItem } from "./synology";
import type { TimelineSection } from "./timeline";

/** Bumped when the shape below changes; an older file is thrown away and rebuilt. */
export const OFFLINE_VERSION = 1;

const DATA_DIR = process.dataDir ?? "";

/** Where the cache is written: the app data directory, beside months.json. */
export const OFFLINE_PATH = DATA_DIR === "" ? "" : `${DATA_DIR}/offline.json`;

/** One timeline view: the query it answers and the photo pages already on disk. */
export interface CachedTimeline {
  queryKey: string;
  sort: SortKey;
  total: number;
  sections: TimelineSection[];
  /** Page number → items, as the grid's own page map. */
  pages: Record<string, PhotoItem[]>;
}

/** One open album's cached first pages, keyed by its order. */
export interface CachedAlbum {
  id: number;
  sort: SortKey;
  total: number;
  photos: PhotoItem[];
}

export interface CachedAlbums {
  albums: AlbumNode[];
  open?: CachedAlbum;
}

export interface OfflineSnapshot {
  version: 1;
  identity: string;
  createdAt: number;
  timeline?: CachedTimeline;
  albums?: CachedAlbums;
}

function finiteInt(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && Math.floor(value) === value;
}

function finiteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function looksLikeSection(value: unknown): value is TimelineSection {
  if (value === null || typeof value !== "object") return false;
  const section = value as Record<string, unknown>;
  return (
    typeof section.key === "string" &&
    typeof section.label === "string" &&
    finiteInt(section.year) &&
    finiteInt(section.month) &&
    finiteInt(section.count) &&
    section.count >= 0 &&
    finiteInt(section.offset) &&
    section.offset >= 0 &&
    typeof section.unknown === "boolean"
  );
}

function looksLikeItem(value: unknown): value is PhotoItem {
  if (value === null || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  if (!finiteInt(item.id) || finiteInt(item.id) === false) return false;
  if (typeof item.filename !== "string") return false;
  if (item.type !== "photo" && item.type !== "video" && item.type !== "live") return false;
  if (!finiteNumber(item.takenAt) || !finiteInt(item.unitId)) return false;
  if (typeof item.cacheKey !== "string" || item.cacheKey === "") return false;
  if (item.ready === null || typeof item.ready !== "object") return false;
  const ready = item.ready as Record<string, unknown>;
  if (typeof ready.sm !== "boolean" || typeof ready.m !== "boolean" || typeof ready.xl !== "boolean") {
    return false;
  }
  if (item.width !== undefined && !finiteNumber(item.width)) return false;
  if (item.height !== undefined && !finiteNumber(item.height)) return false;
  if (item.folderId !== undefined && !finiteInt(item.folderId)) return false;
  if (item.durationMs !== undefined && !finiteNumber(item.durationMs)) return false;
  if (item.container !== undefined && typeof item.container !== "string") return false;
  if (item.codec !== undefined && typeof item.codec !== "string") return false;
  return true;
}

function looksLikeAlbum(value: unknown): value is AlbumNode {
  if (value === null || typeof value !== "object") return false;
  const album = value as Record<string, unknown>;
  if (!finiteInt(album.id) || typeof album.name !== "string" || !finiteInt(album.itemCount)) return false;
  if (album.shared !== undefined && typeof album.shared !== "boolean") return false;
  if (album.coverUnitId !== undefined && !finiteInt(album.coverUnitId)) return false;
  if (album.coverCacheKey !== undefined && typeof album.coverCacheKey !== "string") return false;
  return true;
}

function parsePages(value: unknown): Record<string, PhotoItem[]> | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const pages: Record<string, PhotoItem[]> = {};
  for (const [key, items] of Object.entries(value as Record<string, unknown>)) {
    if (!/^\d+$/.test(key) || !Array.isArray(items) || !items.every(looksLikeItem)) return null;
    pages[key] = items as PhotoItem[];
  }
  return pages;
}

function parseTimeline(value: unknown): CachedTimeline | null {
  if (value === null || typeof value !== "object") return null;
  const timeline = value as Record<string, unknown>;
  if (typeof timeline.queryKey !== "string" || !isSortKey(timeline.sort)) return null;
  if (!finiteInt(timeline.total) || timeline.total < 0) return null;
  if (!Array.isArray(timeline.sections) || !timeline.sections.every(looksLikeSection)) return null;
  const pages = parsePages(timeline.pages);
  if (pages === null) return null;
  return {
    queryKey: timeline.queryKey,
    sort: timeline.sort,
    total: timeline.total,
    sections: timeline.sections as TimelineSection[],
    pages,
  };
}

function parseAlbums(value: unknown): CachedAlbums | null {
  if (value === null || typeof value !== "object") return null;
  const cached = value as Record<string, unknown>;
  if (!Array.isArray(cached.albums) || !cached.albums.every(looksLikeAlbum)) return null;
  let open: CachedAlbum | undefined;
  if (cached.open !== undefined) {
    if (cached.open === null || typeof cached.open !== "object") return null;
    const entry = cached.open as Record<string, unknown>;
    if (!finiteInt(entry.id) || !isSortKey(entry.sort)) return null;
    if (!finiteInt(entry.total) || entry.total < 0) return null;
    if (!Array.isArray(entry.photos) || !entry.photos.every(looksLikeItem)) return null;
    open = {
      id: entry.id,
      sort: entry.sort,
      total: entry.total,
      photos: entry.photos as PhotoItem[],
    };
  }
  return { albums: cached.albums as AlbumNode[], ...(open === undefined ? {} : { open }) };
}

/** JSON text → a snapshot this version can use, or null: never throws. */
export function parseOffline(raw: string | null): OfflineSnapshot | null {
  if (raw === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== "object") return null;
  const file = parsed as Record<string, unknown>;
  if (file.version !== OFFLINE_VERSION) return null;
  if (typeof file.identity !== "string" || file.identity.length === 0) return null;
  if (!finiteInt(file.createdAt) || file.createdAt < 0) return null;
  let timeline: CachedTimeline | undefined;
  if (file.timeline !== undefined) {
    const parsedTimeline = parseTimeline(file.timeline);
    if (parsedTimeline === null) return null;
    timeline = parsedTimeline;
  }
  let albums: CachedAlbums | undefined;
  if (file.albums !== undefined) {
    const parsedAlbums = parseAlbums(file.albums);
    if (parsedAlbums === null) return null;
    albums = parsedAlbums;
  }
  return {
    version: OFFLINE_VERSION,
    identity: file.identity,
    createdAt: file.createdAt,
    ...(timeline === undefined ? {} : { timeline }),
    ...(albums === undefined ? {} : { albums }),
  };
}

/**
 * The file, for the app: an older schema, a damaged file or another NAS all read as
 * "no cache", and the file is removed so the next start does not trip over it again.
 */
export class OfflineStore {
  private readonly file: string;
  private readonly disk: TextDisk;

  constructor(file: string = OFFLINE_PATH, disk: TextDisk = fileDisk) {
    this.file = file;
    this.disk = disk;
  }

  get persistent(): boolean {
    return this.file !== "";
  }

  /** The snapshot when it names `identity`; null (and the file gone) otherwise. */
  async load(identity: string): Promise<OfflineSnapshot | null> {
    if (this.file === "") return null;
    const snapshot = parseOffline(await this.disk.read(this.file));
    if (snapshot === null || snapshot.identity !== identity) {
      await this.clear();
      return null;
    }
    return snapshot;
  }

  async save(snapshot: OfflineSnapshot): Promise<void> {
    if (this.file === "") return;
    await this.disk.write(this.file, `${JSON.stringify(snapshot)}\n`);
  }

  async clear(): Promise<void> {
    if (this.file === "") return;
    await this.disk.remove(this.file);
  }
}
