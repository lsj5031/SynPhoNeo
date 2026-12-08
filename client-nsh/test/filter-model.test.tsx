// The filter model on its own: the official parameter spelling the NAS accepts
// (docs/api-probe.md) and the date parsing the bar leans on.
import { expect, test } from "nsh/test";
import {
  dayLabel,
  dayStart,
  endOfDay,
  filterParams,
  filterSummary,
  hasConditions,
  isKeywordMode,
  NO_FILTER,
} from "../src/filter";

test("a date range becomes the NAS's time=[{start_time, end_time}] with an inclusive end day", () => {
  const from = dayStart("2023-03-01");
  const to = dayStart("2023-03-31");
  expect(from).not.toBe(null);
  expect(to).not.toBe(null);
  if (from === null || to === null) return;

  const params = filterParams({ ...NO_FILTER, from, to });
  expect(params.time).toBe(JSON.stringify([{ start_time: from, end_time: endOfDay(to) }]));
  // The last second of that day, so a whole month does not bleed into April.
  expect(endOfDay(to) - to).toBe(86_399);
  expect(dayLabel(endOfDay(to))).toBe("2023-03-31");
  // A one-sided range sends only the side that is set.
  expect(JSON.parse(filterParams({ ...NO_FILTER, from }).time)).toEqual([{ start_time: from }]);
  expect(JSON.parse(filterParams({ ...NO_FILTER, to }).time)).toEqual([{ end_time: endOfDay(to) }]);
});

test("folders and tags ride as JSON arrays, and nothing else is invented", () => {
  expect(filterParams({ ...NO_FILTER, folderId: 10370 })).toEqual({
    folder_filter: JSON.stringify([10370]),
  });
  expect(filterParams({ ...NO_FILTER, tagIds: [7, 8] })).toEqual({
    general_tag: JSON.stringify([7, 8]),
  });
  // album_id is deliberately never sent: this DSM ignores it (docs/api-probe.md).
  expect(Object.keys(filterParams({ ...NO_FILTER, folderId: 1, tagIds: [2] }))).toEqual([
    "folder_filter",
    "general_tag",
  ]);
});

test("a keyword takes over: the other conditions are dropped for Search.Search", () => {
  const filter = { from: 1, to: 2, folderId: 3, tagIds: [4], keyword: "  IMG_2026 " };
  expect(isKeywordMode(filter)).toBe(true);
  expect(filterParams(filter)).toEqual({});
  expect(isKeywordMode({ ...NO_FILTER, keyword: "   " })).toBe(false);
});

test("dates only parse as YYYY-MM-DD, and only real days", () => {
  expect(dayStart("2024-06-01")).toBe(Date.UTC(2024, 5, 1) / 1000);
  expect(dayStart(" 2024-06-01 ")).not.toBe(null);
  for (const bad of ["2024-6-1", "2024-13-01", "2024-02-30", "", "昨天", "2024/06/01"]) {
    expect(dayStart(bad)).toBe(null);
  }
});

test("hasConditions says whether the library is narrowed, summary says how", () => {
  expect(hasConditions(NO_FILTER)).toBe(false);
  expect(hasConditions({ ...NO_FILTER, keyword: "x" })).toBe(true);
  expect(hasConditions({ ...NO_FILTER, tagIds: [1] })).toBe(true);
  const summary = filterSummary({ from: dayStart("2023-03-01") ?? 0, to: dayStart("2023-03-31") ?? 0, tagIds: [1], keyword: "" });
  expect(summary).toContain("2023-03-01 … 2023-03-31");
  expect(summary).toContain("1 个标签");
});
