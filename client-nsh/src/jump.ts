// What a person actually types when they know when a photo was taken (rule 9):
// `2024-3`, `2024/3`, `2024.3`, `2024年3月`, `2024 3`, `2024`, `2403`, `3/2024`,
// or a bare `3` for the nearest March. One parser, then one list of the months it
// could mean, so the box says where Enter will go before it goes there.

import { formatCount } from "./shared";
import type { TimelineSection } from "./timeline";

/** Years the box and the hint accept; the same range the NAS was probed with. */
export const MIN_YEAR = 1900;
export const MAX_YEAR = 2999;

/** How many months the list under the box shows at most. */
export const MONTH_CHOICES = 8;

/** What was typed, as one of the shapes a month can take. */
export type MonthQuery =
  | { kind: "month"; year: number; month: number }
  | { kind: "year"; year: number }
  | { kind: "monthNumber"; month: number }
  /** A month that cannot exist, e.g. `2024-13`: the list offers the nearest one. */
  | { kind: "impossible"; year: number; month: number }
  | { kind: "invalid" };

function monthOrNull(value: number): number | null {
  return value >= 1 && value <= 12 ? value : null;
}

function yearInRange(year: number): boolean {
  return year >= MIN_YEAR && year <= MAX_YEAR;
}

/**
 * A typed month, in every shape a person uses. `2403` is 2024 年 3 月, but `1999`
 * and `2011` are years: four digits that start with 19 or 20 are read as a year,
 * the other four digits as two-digit year then month.
 */
export function parseMonthText(text: string): MonthQuery {
  const raw = text.trim();
  if (raw === "") return { kind: "invalid" };

  // 202403: six digits, year then month.
  const six = /^(\d{4})(\d{2})$/.exec(raw);
  if (six !== null) {
    const year = Number(six[1]);
    const month = Number(six[2]);
    if (!yearInRange(year)) return { kind: "invalid" };
    const safe = monthOrNull(month);
    return safe === null ? { kind: "impossible", year, month } : { kind: "month", year, month: safe };
  }

  // 2024-3 / 2024/3 / 2024.3 / 2024 3, and 2024-03.
  const dashed = /^(\d{4})[-/.\s]\s*(\d{1,2})\s*月?$/.exec(raw);
  if (dashed !== null) {
    const year = Number(dashed[1]);
    const month = Number(dashed[2]);
    if (!yearInRange(year)) return { kind: "invalid" };
    const safe = monthOrNull(month);
    return safe === null ? { kind: "impossible", year, month } : { kind: "month", year, month: safe };
  }

  // 2024年3月, 2024年3, 2024年.
  const chinese = /^(\d{4})年\s*(\d{1,2})?\s*月?$/.exec(raw);
  if (chinese !== null) {
    const year = Number(chinese[1]);
    if (!yearInRange(year)) return { kind: "invalid" };
    if (chinese[2] === undefined) return { kind: "year", year };
    const month = Number(chinese[2]);
    const safe = monthOrNull(month);
    return safe === null ? { kind: "impossible", year, month } : { kind: "month", year, month: safe };
  }

  // 3/2024, 3-2024, 3.2024.
  const reversed = /^(\d{1,2})[-/.](\d{4})$/.exec(raw);
  if (reversed !== null) {
    const year = Number(reversed[2]);
    const month = monthOrNull(Number(reversed[1]));
    if (!yearInRange(year)) return { kind: "invalid" };
    return month === null
      ? { kind: "impossible", year, month: Number(reversed[1]) }
      : { kind: "month", year, month };
  }

  // A bare number: the month's number, or a four-digit year.
  const bare = /^(\d{1,4})$/.exec(raw);
  if (bare !== null) {
    const digits = bare[1];
    const value = Number(digits);
    if (digits.length === 4) {
      const looksLikeYear = /^(19|20)\d{2}$/.test(digits);
      if (looksLikeYear) return { kind: "year", year: value };
      const twoDigitYear = 2000 + Number(digits.slice(0, 2));
      const pairMonth = monthOrNull(Number(digits.slice(2)));
      if (pairMonth !== null) return { kind: "month", year: twoDigitYear, month: pairMonth };
      return yearInRange(value) ? { kind: "year", year: value } : { kind: "invalid" };
    }
    if (digits.length <= 2) {
      const month = monthOrNull(value);
      return month === null ? { kind: "invalid" } : { kind: "monthNumber", month };
    }
  }

  return { kind: "invalid" };
}

/** One row under the box: a month, its photos, and the way from where the grid is. */
export interface MonthChoice {
  key: string;
  year: number;
  month: number;
  /** `2024 年 3 月` (or `2024 年` for a whole year an album has not read yet). */
  label: string;
  /** Photos in it, or -1 while an album has not read that far. */
  count: number;
  /** Months from the month on screen now: negative is above (newer), 0 is it. */
  distance: number;
  /** `412 张 · 上方 14 个月`, the line beside the month. */
  detail: string;
  /** The month a typo was sent to, drawn as `跳到 …？`. */
  nearest: boolean;
}

export interface MonthList {
  query: MonthQuery;
  rows: MonthChoice[];
  /** A plain reason when the month is not there: `没有 2024 年 13 月`. */
  note: string;
}

/** `2024-3` as the toolbar shows it: `2024 年 3 月`, `2024 年`. */
export function jumpLabel(jump: { year: number; month: number }): string {
  return jump.month === 0 ? `${jump.year} 年` : `${jump.year} 年 ${jump.month} 月`;
}

function monthIndex(year: number, month: number): number {
  return year * 12 + month;
}

/**
 * How far a month is from the one on screen, as the list says it: the grid runs
 * newest first, so a month later in time is above the one in view.
 */
function distanceText(distance: number): string {
  if (distance === 0) return "就是这里";
  return distance > 0 ? `上方 ${distance} 个月` : `下方 ${-distance} 个月`;
}

/**
 * The list under the month box: the months the text names, or the nearest month
 * with the reason it is not there. Nothing is returned for text that is no month at
 * all (`十一月`), so the box can say how to write one instead of guessing.
 */
export function monthChoices(text: string, sections: readonly TimelineSection[], hereKey: string): MonthList {
  const query = parseMonthText(text);
  if (query.kind === "invalid" || sections.length === 0) return { query, rows: [], note: "" };

  const here = sections.find((section) => section.key === hereKey) ?? sections[0];
  const hereIndex = monthIndex(here.year, here.month);

  const rowOf = (section: TimelineSection, nearest = false): MonthChoice => {
    const distance = monthIndex(section.year, section.month) - hereIndex;
    return {
      key: section.key,
      year: section.year,
      month: section.month,
      label: section.label || jumpLabel(section),
      count: section.count,
      distance,
      detail: `${formatCount(section.count)} 张 · ${distanceText(distance)}`,
      nearest,
    };
  };

  const nearestTo = (target: number): TimelineSection =>
    sections.reduce((best, section) => {
      const gap = Math.abs(monthIndex(section.year, section.month) - target);
      const bestGap = Math.abs(monthIndex(best.year, best.month) - target);
      if (gap !== bestGap) return gap < bestGap ? section : best;
      // The same distance either way: the month nearer the grid now, then the newer.
      const near = Math.abs(monthIndex(section.year, section.month) - hereIndex);
      const bestNear = Math.abs(monthIndex(best.year, best.month) - hereIndex);
      if (near !== bestNear) return near < bestNear ? section : best;
      return monthIndex(section.year, section.month) > monthIndex(best.year, best.month) ? section : best;
    });

  const listOf = (sections_: TimelineSection[]): MonthChoice[] =>
    sections_
      .slice()
      .sort((a, b) => {
        const near = Math.abs(monthIndex(a.year, a.month) - hereIndex);
        const far = Math.abs(monthIndex(b.year, b.month) - hereIndex);
        if (near !== far) return near - far;
        return monthIndex(b.year, b.month) - monthIndex(a.year, a.month);
      })
      .slice(0, MONTH_CHOICES)
      .map((section) => rowOf(section));

  if (query.kind === "month") {
    const found = sections.filter((section) => section.year === query.year && section.month === query.month);
    if (found.length > 0) return { query, rows: found.map((section) => rowOf(section)), note: "" };
    return {
      query,
      rows: [rowOf(nearestTo(monthIndex(query.year, query.month)), true)],
      note: `没有 ${query.year} 年 ${query.month} 月`,
    };
  }

  if (query.kind === "impossible") {
    // A month of 13 is December's neighbour, not January's: clamp, then find it.
    const month = Math.min(12, Math.max(1, query.month));
    return {
      query,
      rows: [rowOf(nearestTo(monthIndex(query.year, month)), true)],
      note: `没有 ${query.year} 年 ${query.month} 月`,
    };
  }

  if (query.kind === "year") {
    const found = sections.filter((section) => section.year === query.year);
    if (found.length > 0) return { query, rows: listOf(found), note: "" };
    return {
      query,
      rows: [rowOf(nearestTo(monthIndex(query.year, 6)), true)],
      note: `这里没有 ${query.year} 年的照片`,
    };
  }

  const found = sections.filter((section) => section.month === query.month);
  if (found.length > 0) return { query, rows: listOf(found), note: "" };
  return {
    query,
    rows: [rowOf(nearestTo(monthIndex(here.year, query.month)), true)],
    note: `这里没有 ${query.month} 月的照片`,
  };
}
