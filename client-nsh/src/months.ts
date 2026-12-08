// The library's month structure, kept between runs.
//
// The month bar is not something the NAS answers in one call: `Browse.Item` counts the
// whole library (3.4 s cold on 20,067 photos) and `Browse.Timeline` hands back day
// buckets that are summed into months. Neither changes between two starts of the app,
// so the summary — a total and, per month, its count, its day buckets and the days it
// spans — is written to the app data directory and read back on the next start.
//
// What is on disk says nothing about who the user is: no sid, no did, no password, no
// address, no account. The NAS is named by a hash of its address and the account, which
// is enough to tell a different NAS or account apart and useless for anything else.
//
// Reading is tolerant in the same way the view store is: a file from another schema, a
// half-written one, one naming another NAS — each is dropped and rebuilt, never an error
// the user sees.

import process from "process";

import { fileDisk, type TextDisk } from "./remember";
import type { MonthBucket } from "./synology";

/** Bumped when the shape below changes; an older file is thrown away and rebuilt. */
export const MONTHS_VERSION = 1;

const DATA_DIR = process.dataDir ?? "";

/** Where the structure is written: the app data directory, beside the config. */
export const MONTHS_PATH = DATA_DIR === "" ? "" : `${DATA_DIR}/months.json`;

/** One month's row: what the bar draws, and what the next check compares against. */
export interface MonthSpan {
  /** `2026-8`, the timeline's own section key. */
  key: string;
  year: number;
  month: number;
  /** Items in the month. */
  count: number;
  /** Day buckets the NAS reports behind it. */
  days: number;
  /** The earliest day's start and the latest day's end, in seconds. */
  firstAt: number;
  lastAt: number;
}

export interface MonthStructure {
  version: 1;
  /** When it was written, in ms. */
  createdAt: number;
  /** sha256 of the NAS's address and the account, hex. */
  identity: string;
  /** Everything the library holds, undated photos included. */
  total: number;
  /** Newest month first; a month with no photos is not kept. */
  months: MonthSpan[];
}

/** The name a NAS and an account share: stable, and not the address or the account. */
export function identityOf(baseUrl: string, account: string): string {
  return crypto.createHash("sha256").update(`${baseUrl.trim().toLowerCase()}\n${account.trim()}`).digest("hex");
}

function newerFirst(a: MonthSpan, b: MonthSpan): number {
  return b.year !== a.year ? b.year - a.year : b.month - a.month;
}

/** Month buckets → the rows the cache holds, newest first, empty months dropped. */
export function spansOf(buckets: readonly MonthBucket[]): MonthSpan[] {
  return buckets
    .filter((bucket) => bucket.count > 0)
    .map((bucket) => ({
      key: `${bucket.year}-${bucket.month}`,
      year: bucket.year,
      month: bucket.month,
      count: bucket.count,
      days: bucket.days ?? 0,
      firstAt: bucket.firstAt ?? 0,
      lastAt: bucket.lastAt ?? 0,
    }))
    .sort(newerFirst);
}

/** The dated photos the structure accounts for; the rest of `total` is undated. */
export function datedOf(structure: Pick<MonthStructure, "months">): number {
  let sum = 0;
  for (const month of structure.months) sum += month.count;
  return sum;
}

/** A structure built from a full load: the count and the buckets, together. */
export function structureFrom(
  buckets: readonly MonthBucket[],
  total: number,
  identity: string,
  now: number,
): MonthStructure {
  return {
    version: MONTHS_VERSION,
    createdAt: now,
    identity,
    total: Math.max(0, Math.floor(total)),
    months: spansOf(buckets),
  };
}

/**
 * The structure after asking the NAS what it holds from `fromAt` on.
 *
 * `fresh` is the answer — the buckets the range covers, newest month included, and any
 * month created since. A month that comes back is replaced by what came back; a cached
 * month inside the range that came back empty is dropped (its photos were deleted); a
 * month older than the range is kept as it is. `total` moves by the same difference, so
 * undated photos (which no range covers) stay counted. A NAS that answers the range with
 * the whole library gives every month back, which replaces all of them: a full reload by
 * another name, and just as correct.
 */
export function mergeFrom(
  base: MonthStructure,
  fresh: readonly MonthBucket[],
  rangeTotal: number,
  fromAt: number,
  now: number,
): MonthStructure {
  const spans = spansOf(fresh);
  const reported = new Set(spans.map((month) => month.key));
  const kept: MonthSpan[] = [];
  let replacedCount = 0;
  for (const month of base.months) {
    const inRange = month.lastAt >= fromAt;
    if (reported.has(month.key) || inRange) replacedCount += month.count;
    else kept.push(month);
  }
  const total = Math.max(0, base.total - replacedCount + Math.max(0, rangeTotal));
  return {
    version: MONTHS_VERSION,
    createdAt: now,
    identity: base.identity,
    total,
    months: [...kept, ...spans].sort(newerFirst),
  };
}

function finiteInt(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && Math.floor(value) === value;
}

function looksLikeSpan(value: unknown): value is MonthSpan {
  if (value === null || typeof value !== "object") return false;
  const month = value as Record<string, unknown>;
  if (!finiteInt(month.year) || month.year < 0) return false;
  if (!finiteInt(month.month) || month.month < 0 || month.month > 12) return false;
  if (month.key !== `${month.year}-${month.month}`) return false;
  if (!finiteInt(month.count) || month.count < 0) return false;
  if (!finiteInt(month.days) || month.days < 0) return false;
  if (!finiteInt(month.firstAt) || month.firstAt < 0) return false;
  if (!finiteInt(month.lastAt) || month.lastAt < month.firstAt) return false;
  return true;
}

/** JSON text → a structure this version can use, or null: never throws. */
export function parseStructure(raw: string | null): MonthStructure | null {
  if (raw === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== "object") return null;
  const file = parsed as Record<string, unknown>;
  if (file.version !== MONTHS_VERSION) return null;
  if (typeof file.identity !== "string" || file.identity.length === 0) return null;
  if (!finiteInt(file.total) || file.total < 0) return null;
  if (!finiteInt(file.createdAt) || file.createdAt < 0) return null;
  if (!Array.isArray(file.months) || !file.months.every(looksLikeSpan)) return null;
  return {
    version: MONTHS_VERSION,
    createdAt: file.createdAt,
    identity: file.identity,
    total: file.total,
    months: (file.months as MonthSpan[]).slice().sort(newerFirst),
  };
}

/**
 * The file, for the app: an older schema, a damaged file or another NAS all read as
 * "no cache", and the file is removed so the next start does not trip over it again.
 */
export class MonthStore {
  private readonly file: string;
  private readonly disk: TextDisk;

  constructor(file: string = MONTHS_PATH, disk: TextDisk = fileDisk) {
    this.file = file;
    this.disk = disk;
  }

  get persistent(): boolean {
    return this.file !== "";
  }

  /** The structure when it names `identity`; null (and the file gone) otherwise. */
  async load(identity: string): Promise<MonthStructure | null> {
    if (this.file === "") return null;
    const structure = parseStructure(await this.disk.read(this.file));
    if (structure === null) {
      await this.clear();
      return null;
    }
    if (structure.identity !== identity) {
      await this.clear();
      return null;
    }
    return structure;
  }

  /** Temp file then rename: a crash mid-write leaves the old file, never half of one. */
  async save(structure: MonthStructure): Promise<void> {
    if (this.file === "") return;
    await this.disk.write(this.file, `${JSON.stringify(structure)}\n`);
  }

  async clear(): Promise<void> {
    if (this.file === "") return;
    await this.disk.remove(this.file);
  }
}
