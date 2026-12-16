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
  /** Months from the month on screen now: positive is above (newer), 0 is it. */
  distance: number;
  /** `412 张 · 上方 14 个月`, the line beside the month. */
  detail: string;
}

export interface MonthList {
  query: MonthQuery;
  rows: MonthChoice[];
}

/** `2024-3` as the toolbar shows it: `2024 年 3 月`, `2024 年`. */
export function jumpLabel(jump: { year: number; month: number }): string {
  return jump.month === 0 ? `${jump.year} 年` : `${jump.year} 年 ${jump.month} 月`;
}

function monthIndex(year: number, month: number): number {
  return year * 12 + month;
}

/**
 * The month with photos nearest `year`/`month`; a tie goes to the earlier month, so
 * February between January and May lands on January. `undefined` for a list with no
 * months at all. The month box and an album's forward read both use this one rule.
 */
export function nearestMonth(
  sections: readonly TimelineSection[],
  year: number,
  month: number,
): TimelineSection | undefined {
  // A whole year is looked for at its middle: June is as far from January as from
  // December, so the year's own months win wherever they are.
  return nearestToIndex(sections, monthIndex(year, month === 0 ? 6 : Math.min(12, Math.max(1, month))));
}

/** The one tidying rule, by `monthIndex`: nearest wins, and an even gap goes earlier. */
function nearestToIndex(sections: readonly TimelineSection[], target: number): TimelineSection | undefined {
  return sections.reduce<TimelineSection | undefined>((best, section) => {
    if (best === undefined) return section;
    const gap = Math.abs(monthIndex(section.year, section.month) - target);
    const bestGap = Math.abs(monthIndex(best.year, best.month) - target);
    if (gap !== bestGap) return gap < bestGap ? section : best;
    // February between January and March is as near to each: January is taken.
    return monthIndex(section.year, section.month) < monthIndex(best.year, best.month) ? section : best;
  }, undefined);
}

/**
 * The list under the month box: the months the text names, or — when that month has
 * no photos — the nearest month that does. A gap is not an error: January and May in
 * an album means February lands on January, and the row says so before Enter is
 * pressed. Nothing is returned for text that is no month at all (`十一月`), so the
 * box can say how to write one instead of guessing.
 */
export function monthChoices(text: string, sections: readonly TimelineSection[], hereKey: string): MonthList {
  const query = parseMonthText(text);
  if (query.kind === "invalid" || sections.length === 0) return { query, rows: [] };

  const here = sections.find((section) => section.key === hereKey) ?? sections[0];
  const hereIndex = monthIndex(here.year, here.month);

  const rowOf = (section: TimelineSection): MonthChoice => {
    const distance = monthIndex(section.year, section.month) - hereIndex;
    return {
      key: section.key,
      year: section.year,
      month: section.month,
      label: section.label || jumpLabel(section),
      count: section.count,
      distance,
      detail: `${formatCount(section.count)} 张`,
    };
  };

  /** The month with photos nearest `target`; a tie goes to the earlier month. */
  const nearestTo = (target: number): TimelineSection => nearestToIndex(sections, target) ?? sections[0];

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
      // The chosen rows read newest first, the same order as the timeline.
      .sort((a, b) => monthIndex(b.year, b.month) - monthIndex(a.year, a.month))
      .map((section) => rowOf(section));

  if (query.kind === "month") {
    const target = monthIndex(query.year, query.month);
    const found = sections.filter((section) => section.year === query.year && section.month === query.month);
    if (found.length > 0) {
      const rest = sections
        .filter((section) => !(section.year === query.year && section.month === query.month))
        .slice()
        .sort((a, b) => {
          const near = Math.abs(monthIndex(a.year, a.month) - target);
          const far = Math.abs(monthIndex(b.year, b.month) - target);
          if (near !== far) return near - far;
          return monthIndex(b.year, b.month) - monthIndex(a.year, a.month);
        });
      const chosen = [...found, ...rest].slice(0, MONTH_CHOICES);
      // The typed month stays in the list; the rows read newest first.
      return {
        query,
        rows: chosen
          .sort((a, b) => monthIndex(b.year, b.month) - monthIndex(a.year, a.month))
          .map((section) => rowOf(section)),
      };
    }
    return { query, rows: [rowOf(nearestTo(target))] };
  }

  if (query.kind === "impossible") {
    // A month of 13 is December's neighbour, not January's: clamp, then find it.
    const month = Math.min(12, Math.max(1, query.month));
    return { query, rows: [rowOf(nearestTo(monthIndex(query.year, month)))] };
  }

  if (query.kind === "year") {
    const found = sections.filter((section) => section.year === query.year);
    if (found.length > 0) return { query, rows: listOf(found) };
    return { query, rows: [rowOf(nearestTo(monthIndex(query.year, 6)))] };
  }

  const found = sections.filter((section) => section.month === query.month);
  if (found.length > 0) return { query, rows: listOf(found) };
  return { query, rows: [rowOf(nearestTo(monthIndex(here.year, query.month)))] };
}
