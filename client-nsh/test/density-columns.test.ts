// The three densities always give different column counts: on a wide (maximised)
// window a flat column cap made small and medium look the same.
import { expect, test } from "nsh/test";
import { densityColumns } from "../src/remember";

/** Grid inner widths: wide windows, normal 1280, narrow 500, tiny window. */
const INNER_WIDTHS = [2600, 1920, 1800, 1264, 944, 500, 320, 240, 120, 1];

test("列数在每个宽度下都是 小 > 中 > 大，且至少 2 列", () => {
  for (const inner of INNER_WIDTHS) {
    const large = densityColumns(inner, "large");
    const medium = densityColumns(inner, "medium");
    const small = densityColumns(inner, "small");
    expect(large).toBeGreaterThanOrEqual(2);
    expect(medium).toBeGreaterThan(large);
    expect(small).toBeGreaterThan(medium);
  }
});

test("宽窗口不再撞上限：1920 像素宽时小 / 中 / 大各有不同列数", () => {
  const large = densityColumns(1920, "large");
  const medium = densityColumns(1920, "medium");
  const small = densityColumns(1920, "small");
  expect(small).toBeGreaterThan(10);
  expect(small).toBeGreaterThan(medium);
  expect(medium).toBeGreaterThan(large);
});

test("常用宽度下的列数", () => {
  // 1280 窗口：inner = 1280 - 16 (scrollbar gutter) = 1264 → 9 / 7 / 5。
  expect(densityColumns(1264, "small")).toBe(9);
  expect(densityColumns(1264, "medium")).toBe(7);
  expect(densityColumns(1264, "large")).toBe(5);
  // 窄窗 500 → 4 / 3 / 2；最窄也保持 小 > 中 > 大。
  expect(densityColumns(500, "small")).toBe(4);
  expect(densityColumns(500, "medium")).toBe(3);
  expect(densityColumns(500, "large")).toBe(2);
  expect(densityColumns(1, "small")).toBe(4);
  expect(densityColumns(1, "medium")).toBe(3);
  expect(densityColumns(1, "large")).toBe(2);
});
