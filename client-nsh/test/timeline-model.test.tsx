// The timeline's layout model, on its own: sections from the real NAS distribution
// (test/fixtures/timeline-buckets.json, captured 2026-12-08), the undated tail, and
// the axis's count-proportional spans.
import { expect, test } from "nsh/test";
import real from "./fixtures/timeline-buckets.json";
import skewed from "./fixtures/timeline-buckets-skewed.json";
import {
  buildRows,
  monthSections,
  rowAtOffset,
  rowStarts,
  yearSpans,
  sectionAtRatio,
  firstPhotoRowOfSection,
  contentHeight,
} from "../src/timeline";

test("the real distribution becomes 116 month sections, newest first", () => {
  const sections = monthSections(real.months, 0);
  expect(sections.length).toBe(116);
  expect(sections[0].label).toBe("2026 年 8 月");
  expect(sections[sections.length - 1].label).toBe("2017 年 1 月");
  expect(sections[0].offset).toBe(0);

  let expected = 0;
  for (const section of sections) {
    expect(section.offset).toBe(expected);
    expected += section.count;
  }
  expect(expected).toBe(20067);
  expect(sections.every((section) => section.unknown === false)).toBe(true);
});

test("photos without a date go last, under 未知日期", () => {
  const sections = monthSections(real.months, 12);
  const last = sections[sections.length - 1];
  expect(last.label).toBe("未知日期");
  expect(last.unknown).toBe(true);
  expect(last.offset).toBe(20067);
  expect(last.count).toBe(12);
});

test("rows: one header per section, then rows of whole columns", () => {
  const sections = monthSections(
    [
      { year: 2024, month: 6, count: 15 },
      { year: 2024, month: 5, count: 1 },
    ],
    0,
  );
  const rows = buildRows(sections, 7);
  expect(rows.filter((row) => row.kind === "header").length).toBe(2);
  expect(rows.filter((row) => row.kind === "photos").length).toBe(4); // ceil(15/7)=3 + ceil(1/7)=1
  const firstPhotoRow = rows.findIndex((row) => row.kind === "photos");
  expect(rows[firstPhotoRow].from).toBe(0);
  expect(rows[firstPhotoRow].count).toBe(7);
});

test("the axis gives a year its share of the photos, not of the timeline", () => {
  const sections = monthSections(skewed.months, 0);
  const rows = buildRows(sections, 4);
  const spans = yearSpans(sections, rows);
  expect(spans.map((span) => span.year)).toEqual([2024, 2023]);

  const small = spans[0].end - spans[0].start;
  const large = spans[1].end - spans[1].start;
  const ratio = small / large;
  // 100 vs 5000 is 1:50; allow 10 % either way.
  expect(ratio).toBeGreaterThan(0.018);
  expect(ratio).toBeLessThan(0.022);
  expect(spans[0].start).toBe(0);
  expect(Math.abs(spans[1].end - 1) < 1e-9).toBe(true);
});

test("a drag at a ratio names the month under it, and its first row", () => {
  const sections = monthSections(
    [
      { year: 2024, month: 6, count: 60 },
      { year: 2024, month: 5, count: 60 },
      { year: 2023, month: 3, count: 120 },
    ],
    0,
  );
  const rows = buildRows(sections, 4);
  const spans = yearSpans(sections, rows);

  expect(sectionAtRatio(sections, spans, 0)?.label).toBe("2024 年 6 月");
  // 2023 starts halfway down a 60/60/120 split.
  expect(sectionAtRatio(sections, spans, 0.5)?.label).toBe("2023 年 3 月");
  expect(sectionAtRatio(sections, spans, 1)?.label).toBe("2023 年 3 月");
  expect(firstPhotoRowOfSection(rows, 2)).toBeGreaterThan(0);
});

test("row offsets are monotonic and cover the content", () => {
  const sections = monthSections(
    [
      { year: 2024, month: 6, count: 20 },
      { year: 2024, month: 5, count: 9 },
    ],
    3,
  );
  const rows = buildRows(sections, 5);
  const starts = rowStarts(rows, 180);
  for (let i = 1; i < starts.length; i++) expect(starts[i]).toBeGreaterThan(starts[i - 1]);
  expect(rowAtOffset(starts, 0)).toBe(0);
  expect(rowAtOffset(starts, contentHeight(rows, 180) - 1)).toBe(rows.length - 1);
  expect(rowAtOffset(starts, starts[3] + 1)).toBe(3);
});
