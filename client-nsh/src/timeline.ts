// The timeline's layout model, kept free of views so it can be tested on its own:
// month sections from the NAS's day buckets, a flat row list for the virtualised
// list, and the year spans the axis is drawn from. The axis spaces a year by how
// many photos it holds (PRD §5.3), not by elapsed time.

import type { MonthBucket } from "./synology";

/** A section header row's height, in points. */
export const HEADER_HEIGHT = 34;
/** The space under a photo row, between it and the next row. */
/**
 * A row's height: a month header row is `HEADER_HEIGHT`, a photos row is exactly
 * `tileSize`. The grids draw a photos row as one line of tiles `tileSize` tall, with
 * the gap between the tiles across the row and none down it, so counting a row gap
 * here made every row start 8 points above where it was drawn: `rowStarts` drifted
 * from the grid by a gap a row, and the pinned month named the boundary the sum had
 * reached rather than the one on screen (and a jump landed short).
 */
/** Label of the section undated photos fall into; always last. */
export const UNKNOWN_LABEL = "未知日期";

export interface TimelineSection {
  /** `2026-8`, or `unknown`. */
  key: string;
  /** 0 for the undated section. */
  year: number;
  month: number;
  count: number;
  label: string;
  /** The section's first item, as a global index in the library's order. */
  offset: number;
  unknown: boolean;
}

export interface TimelineRow {
  key: string;
  kind: "header" | "photos";
  /** Index into the sections. */
  section: number;
  /** First global item index of the row (photos rows; a header keeps its section's). */
  from: number;
  /** Items in the row (0 for a header). */
  count: number;
}

export interface YearSpan {
  year: number;
  count: number;
  /** Where the year starts and ends along the axis, as 0…1 of its length. */
  start: number;
  end: number;
  /** The row of the year's first photo. */
  firstPhotoRow: number;
}

export function monthLabel(year: number, month: number): string {
  return `${year} 年 ${month} 月`;
}

/**
 * Buckets → sections, newest first; zero-count months are dropped, and whatever
 * the buckets do not account for (undated photos) goes last under 未知日期.
 */
export function monthSections(
  buckets: readonly MonthBucket[],
  unknownCount: number,
): TimelineSection[] {
  const dated = buckets
    .filter((bucket) => bucket.count > 0)
    .slice()
    .sort((a, b) => (b.year !== a.year ? b.year - a.year : b.month - a.month));

  const sections: TimelineSection[] = [];
  let offset = 0;
  for (const bucket of dated) {
    sections.push({
      key: `${bucket.year}-${bucket.month}`,
      year: bucket.year,
      month: bucket.month,
      count: bucket.count,
      label: monthLabel(bucket.year, bucket.month),
      offset,
      unknown: false,
    });
    offset += bucket.count;
  }

  if (unknownCount > 0) {
    sections.push({
      key: "unknown",
      year: 0,
      month: 0,
      count: unknownCount,
      label: UNKNOWN_LABEL,
      offset,
      unknown: true,
    });
  }
  return sections;
}

/** A header row per section, then one row per `columns` photos of it. */
export function buildRows(
  sections: readonly TimelineSection[],
  columns: number,
): TimelineRow[] {
  const safeColumns = Math.max(1, Math.floor(columns));
  const rows: TimelineRow[] = [];
  sections.forEach((section, index) => {
    // A section with no label is not a month: it is the whole list, flat.
    if (section.label !== "") {
      rows.push({ key: `${section.key}:header`, kind: "header", section: index, from: section.offset, count: 0 });
    }
    for (let start = 0; start < section.count; start += safeColumns) {
      rows.push({
        key: `${section.key}:${start}`,
        kind: "photos",
        section: index,
        from: section.offset + start,
        count: Math.min(safeColumns, section.count - start),
      });
    }
  });
  return rows;
}

export function rowHeight(row: TimelineRow, tileSize: number): number {
  return row.kind === "header" ? HEADER_HEIGHT : tileSize;
}

/**
 * Month buckets from a page of photos, for a grid drawn before the NAS reports
 * them: the first page of 120 already belongs to a few months. Local time, and
 * only these photos — the real buckets replace them when they arrive.
 */
export function bucketsOfItems(items: readonly { takenAt: number }[]): MonthBucket[] {
  const months = new Map<string, MonthBucket>();
  for (const item of items) {
    if (!(item.takenAt > 0)) continue;
    const date = new Date(item.takenAt * 1000);
    const year = date.getFullYear();
    const month = date.getMonth() + 1;
    const key = `${year}-${month}`;
    const known = months.get(key);
    if (known === undefined) months.set(key, { year, month, count: 1 });
    else known.count += 1;
  }
  return [...months.values()].sort((a, b) => (b.year !== a.year ? b.year - a.year : b.month - a.month));
}

/**
 * The whole list as one run, for a sort that has no months: no header row, no year
 * on the axis (`unknown` keeps it off), and the sticky bar names nothing.
 */
export function flatSection(count: number): TimelineSection {
  return { key: "flat", year: 0, month: 0, count, label: "", offset: 0, unknown: true };
}

/**
 * An album's photos → the same sections the timeline uses, in the order the album
 * lists them (`takentime desc`, docs/api-probe.md §14). One section starts where the
 * month changes; a photo without a date joins the 未知日期 section, wherever it sits.
 * The offsets are the album's own item positions: the grid scrolls to those.
 */
export function sectionsOfItems(items: readonly { takenAt: number }[]): TimelineSection[] {
  const sections: TimelineSection[] = [];
  let offset = 0;
  for (const item of items) {
    let year = 0;
    let month = 0;
    let key = "unknown";
    let label = UNKNOWN_LABEL;
    if (item.takenAt > 0) {
      const date = new Date(item.takenAt * 1000);
      year = date.getFullYear();
      month = date.getMonth() + 1;
      key = `${year}-${month}`;
      label = monthLabel(year, month);
    }
    const last = sections[sections.length - 1];
    if (last !== undefined && last.key === key) {
      last.count += 1;
    } else {
      sections.push({ key, year, month, count: 1, label, offset, unknown: year === 0 });
    }
    offset += 1;
  }
  return sections;
}

/** Each row's top, as a prefix sum: what the sticky header and the axis rely on. */
export function rowStarts(rows: readonly TimelineRow[], tileSize: number): number[] {
  const starts = new Array<number>(rows.length);
  let y = 0;
  for (let i = 0; i < rows.length; i++) {
    starts[i] = y;
    y += rowHeight(rows[i], tileSize);
  }
  return starts;
}

export function contentHeight(rows: readonly TimelineRow[], tileSize: number): number {
  let height = 0;
  for (const row of rows) height += rowHeight(row, tileSize);
  return height;
}

/**
 * The row the viewport's top edge is in, by binary search over the starts. A
 * fractional row height comes back from the platform a hair below the value the
 * app asked to scroll to (567.33331 for 567.33333); half a point of slack keeps
 * the row that was scrolled to, instead of the one above it.
 */
export function rowAtOffset(starts: readonly number[], y: number): number {
  if (starts.length === 0) return 0;
  const SLACK = 0.5;
  if (y <= starts[0] + SLACK) return 0;
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (starts[mid] <= y + SLACK) low = mid;
    else high = mid - 1;
  }
  return low;
}

/**
 * Year spans for the axis, newest first, each as long as its share of the photos.
 * The undated section has no year and is left off the axis.
 */
export function yearSpans(
  sections: readonly TimelineSection[],
  rows: readonly TimelineRow[],
): YearSpan[] {
  const counts = new Map<number, number>();
  const order: number[] = [];
  for (const section of sections) {
    if (section.unknown) continue;
    if (!counts.has(section.year)) {
      counts.set(section.year, 0);
      order.push(section.year);
    }
    counts.set(section.year, (counts.get(section.year) ?? 0) + section.count);
  }

  const total = order.reduce((sum, year) => sum + (counts.get(year) ?? 0), 0);
  if (total <= 0) return [];

  const firstRowOfYear = new Map<number, number>();
  rows.forEach((row, index) => {
    if (row.kind !== "photos") return;
    const year = sections[row.section]?.year ?? 0;
    if (year > 0 && !firstRowOfYear.has(year)) firstRowOfYear.set(year, index);
  });

  const spans: YearSpan[] = [];
  let cursor = 0;
  for (const year of order) {
    const count = counts.get(year) ?? 0;
    spans.push({
      year,
      count,
      start: cursor / total,
      end: (cursor + count) / total,
      firstPhotoRow: firstRowOfYear.get(year) ?? 0,
    });
    cursor += count;
  }
  return spans;
}

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

export function yearAtRatio(spans: readonly YearSpan[], ratio: number): YearSpan | undefined {
  if (spans.length === 0) return undefined;
  const at = clamp01(ratio);
  for (const span of spans) if (at < span.end) return span;
  return spans[spans.length - 1];
}

/**
 * The section a drag at `ratio` lands on: the year's share of the axis maps to its
 * share of the photos, and the photo's global index names the month it is in.
 */
export function sectionAtRatio(
  sections: readonly TimelineSection[],
  spans: readonly YearSpan[],
  ratio: number,
): TimelineSection | undefined {
  const span = yearAtRatio(spans, ratio);
  if (span === undefined) return undefined;
  const within = span.end === span.start ? 0 : (clamp01(ratio) - span.start) / (span.end - span.start);
  const itemIndex = Math.min(span.count - 1, Math.floor(within * span.count));

  const yearSections = sections.filter((section) => section.year === span.year);
  for (const section of yearSections) {
    if (itemIndex >= section.offset - yearSections[0].offset && itemIndex < section.offset - yearSections[0].offset + section.count) {
      return section;
    }
  }
  return yearSections[0];
}

/**
 * How far one line of a mouse wheel scrolls the grid, in points.
 *
 * The platform already does the hard part: a touchpad's `PixelDelta` is points and
 * scrolls as it is, and a mouse notch's `LineDelta` is multiplied by this number (on
 * Windows a notch is three lines). What it cannot know is how tall a row of this grid
 * is — its own default of 16 pt a line is 48 pt a notch, about a tenth of a window at
 * 200% scaling, which is the "crawling" the wheel had.
 *
 * One notch here is one row, or a third of the viewport when a row is shorter than
 * that — so a notch always moves a visible amount, and the same amount in rows at any
 * display scaling, because both numbers are in points and the row is built from them.
 */
export function wheelLineHeight(tile: number, viewport: number): number {
  const row = Math.max(1, tile + 8);
  const notch = Math.max(row, viewport / 3);
  return Math.round(Math.min(400, Math.max(12, notch / 3)));
}

/** The row of a section's first photo, for the axis to scroll to. */
export function firstPhotoRowOfSection(
  rows: readonly TimelineRow[],
  sectionIndex: number,
): number {
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].kind === "photos" && rows[i].section === sectionIndex) return i;
  }
  return 0;
}

/** The row of a section's own header, or its first photo row when it has none. */
export function headerRowOfSection(rows: readonly TimelineRow[], sectionIndex: number): number {
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].kind === "header" && rows[i].section === sectionIndex) return i;
  }
  return firstPhotoRowOfSection(rows, sectionIndex);
}

/**
 * The scroll offset that puts a section's header right under the sticky bar: the
 * header's own top, less the bar's height, and never above the grid's start. This is
 * the offset the drawn grid lands on, because `rowStarts` sums the heights the rows
 * are drawn with (`rowHeight`, `tileSize`); no fudge constant is added.
 */
export function sectionTop(
  rows: readonly TimelineRow[],
  starts: readonly number[],
  sectionIndex: number,
  stickyHeight: number,
): number {
  return Math.max(0, (starts[headerRowOfSection(rows, sectionIndex)] ?? 0) - stickyHeight);
}
