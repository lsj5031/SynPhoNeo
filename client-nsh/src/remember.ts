// The view the app comes back to: density, filter and the photo at the top of the
// grid. It lives next to the session snapshot in the app data directory (not in
// nas.config.json), as plain JSON — none of it is a secret, only the sid is.
//
// Restoring is tolerant on purpose: a filter is kept even when the library changed
// under it, and a photo that is gone falls back to the first photo of its month,
// never to a blank grid.

import { mkdir, readFile, rename, unlink, writeFile } from "fs/promises";
import process from "process";
import type { Place } from "./filter";
import { DEFAULT_SORT, isSortKey, type SortKey } from "./sort";
import { firstPhotoRowOfSection, GRID_GUTTER, type TimelineRow, type TimelineSection } from "./timeline";

export type Density = "small" | "medium" | "large";

/** The tile width each density aims for; the column count follows from it. */
export const DENSITY_TILE: Readonly<Record<Density, number>> = {
  small: 120,
  medium: 168,
  large: 240,
};

/**
 * How many columns a density gets in a grid's inner width. `large` aims at 240 pt,
 * `medium` at 168 pt and `small` at 120 pt; each smaller density keeps at least one
 * column more than the next larger one, so the three buttons always give different
 * grids — on a wide window the plain aim counts would all hit the same cap. Two
 * columns is the floor.
 */
export function densityColumns(inner: number, density: Density): number {
  const fit = (tile: number) => Math.max(2, Math.floor((Math.max(1, inner) + GRID_GUTTER) / (tile + GRID_GUTTER)));
  const large = fit(DENSITY_TILE.large);
  if (density === "large") return large;
  const medium = Math.max(large + 1, fit(DENSITY_TILE.medium));
  if (density === "medium") return medium;
  return Math.max(medium + 1, fit(DENSITY_TILE.small));
}

export function isDensity(value: unknown): value is Density {
  return value === "small" || value === "medium" || value === "large";
}

export type RememberedSort = "count" | "name";
export type RememberedMode = "timeline" | "albums";

export interface RememberedView {
  /**
   * The schema. `1` had density, filter and the top photo only; `2` adds the view
   * and the facet order. A `1` file still loads and reads as `2` with the defaults.
   */
  version: 2;
  /** Which middle the window came back to (rule 8). */
  view: RememberedMode;
  /**
   * 地点 (rule 8): written from schema 3 on. A file without it falls back to
   * `view` and to the folder the old schema kept in `filter.folderId`.
   */
  place?: Place;
  /** The order the camera/lens/type panel came back to (rule 8). */
  facetSort: RememberedSort;
  density: Density;
  filter: {
    from?: number;
    to?: number;
    folderId?: number;
    /** The folder's path, so the chip can name it before the tree is loaded. */
    folderName?: string;
    tagIds: number[];
    /** Camera, lens and type: the ids `Search.Filter` hands out. */
    cameraId?: number;
    lensId?: number;
    itemType?: number;
    keyword: string;
  };
  /**
   * The library's own order (schema 2 files without it read as `takentime desc`),
   * and each album's, by album id — an album keeps the order it was given.
   */
  sort?: SortKey;
  albumSorts?: Record<string, SortKey>;
  /** The album whose grid was open, and how far down it was, in points. */
  albumId?: number;
  albumScroll?: number;
  /** The month at the top of the grid. */
  year: number;
  month: number;
  /** The photo at the top of the grid, as a global index in the timeline. */
  itemIndex: number;
}

/** Where the view is written. The real one is the data directory; tests give a map. */
export interface TextDisk {
  read(path: string): Promise<string | null>;
  write(path: string, text: string): Promise<void>;
  remove(path: string): Promise<void>;
}

const DATA_DIR = process.dataDir ?? "";

export const REMEMBER_PATH = DATA_DIR === "" ? "" : `${DATA_DIR}/view.json`;

function parentOf(path: string): string {
  const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return cut <= 0 ? "." : path.slice(0, cut);
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** Temp file then rename, as the session store does. */
export const fileDisk: TextDisk = {
  async read(path) {
    try {
      return decoder.decode(new Uint8Array(await readFile(path)));
    } catch {
      return null;
    }
  },
  async write(path, text) {
    await mkdir(parentOf(path), { recursive: true });
    const temp = `${path}.tmp`;
    await writeFile(temp, encoder.encode(text));
    await rename(temp, path);
  },
  async remove(path) {
    try {
      await unlink(path);
    } catch {
      // Already gone.
    }
  },
};

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** Each album's order, with anything this build cannot ask for left out. */
function albumSortsOf(value: unknown): Record<string, SortKey> {
  if (value === null || typeof value !== "object") return {};
  const out: Record<string, SortKey> = {};
  for (const [id, sort] of Object.entries(value as Record<string, unknown>)) {
    if (/^\d+$/.test(id) && isSortKey(sort)) out[id] = sort;
  }
  return out;
}

function looksValid(value: unknown): boolean {
  if (value === null || typeof value !== "object") return false;
  const view = value as Record<string, unknown>;
  if (view.version !== 1 && view.version !== 2) return false;
  if (!isDensity(view.density)) return false;
  if (!finite(view.year) || !finite(view.month) || !finite(view.itemIndex)) return false;
  const filter = view.filter;
  if (filter === null || typeof filter !== "object") return false;
  const f = filter as Record<string, unknown>;
  if (!Array.isArray(f.tagIds) || typeof f.keyword !== "string") return false;
  for (const key of ["from", "to", "folderId", "cameraId", "lensId", "itemType"]) {
    if (f[key] !== undefined && !finite(f[key])) return false;
  }
  if (f.folderName !== undefined && typeof f.folderName !== "string") return false;
  return true;
}

export class RememberStore {
  constructor(
    private readonly file: string = REMEMBER_PATH,
    private readonly disk: TextDisk = fileDisk,
    /** Lets a fixture show what was saved last, without reading the disk. */
    private readonly onSave?: (view: RememberedView) => void,
  ) {}

  get persistent(): boolean {
    return this.file !== "";
  }

  async load(): Promise<RememberedView | null> {
    if (this.file === "") return null;
    const raw = await this.disk.read(this.file);
    if (raw === null) return null;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!looksValid(parsed)) return null;
      const view = parsed as Record<string, unknown>;
      // A version 1 file predates the view and the facet order: its defaults are the
      // ones it was written with, so nothing it knew is lost.
      return {
        ...(view as unknown as RememberedView),
        version: 2,
        view: view.view === "albums" ? "albums" : "timeline",
        facetSort: view.facetSort === "name" ? "name" : "count",
        // A sort this build does not know (an older file, a newer one) falls back to
        // the default rather than to no order at all.
        sort: isSortKey(view.sort) ? view.sort : DEFAULT_SORT,
        albumSorts: albumSortsOf(view.albumSorts),
        albumId: finite(view.albumId) && view.albumId >= 0 ? view.albumId : undefined,
        albumScroll: finite(view.albumScroll) && view.albumScroll >= 0 ? view.albumScroll : undefined,
      };
    } catch {
      return null;
    }
  }

  async save(view: RememberedView): Promise<void> {
    if (this.file === "") return;
    await this.disk.write(this.file, JSON.stringify(view));
    this.onSave?.(view);
  }

  async clear(): Promise<void> {
    if (this.file === "") return;
    await this.disk.remove(this.file);
  }
}

/**
 * The row to show for a remembered view: the photo itself when it still exists,
 * else the first photo of its month, else the top. `total` is the library's size
 * NOW — a filter that grew or shrank is exactly when the photo may be gone.
 */
export function restoreRow(
  rows: readonly TimelineRow[],
  sections: readonly TimelineSection[],
  view: Pick<RememberedView, "year" | "month" | "itemIndex">,
  total: number,
): { row: number; exact: boolean } {
  if (view.itemIndex >= 0 && view.itemIndex < total) {
    for (let index = 0; index < rows.length; index++) {
      const row = rows[index];
      if (row.kind === "photos" && view.itemIndex >= row.from && view.itemIndex < row.from + row.count) {
        return { row: index, exact: true };
      }
    }
  }
  const section = sections.findIndex((entry) => entry.year === view.year && entry.month === view.month);
  if (section >= 0) return { row: firstPhotoRowOfSection(rows, section), exact: false };
  return { row: 0, exact: false };
}

/** The photo at the top of the grid, for saving: the row's first item, or the section's. */
export function itemAtRow(
  rows: readonly TimelineRow[],
  sections: readonly TimelineSection[],
  rowIndex: number,
): { year: number; month: number; itemIndex: number } {
  const row = rows[rowIndex];
  if (row === undefined) return { year: 0, month: 0, itemIndex: 0 };
  const section = sections[row.section];
  return {
    year: section?.year ?? 0,
    month: section?.month ?? 0,
    itemIndex: row.kind === "photos" ? row.from : (section?.offset ?? 0),
  };
}
