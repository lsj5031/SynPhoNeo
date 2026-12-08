// How far one mouse-wheel notch moves the grid.
//
// The platform turns a touchpad's PixelDelta into points as it is, and a mouse notch's
// LineDelta into `wheelLineHeight` points a line (three lines to a notch on Windows).
// Its default line is 16 pt, so a notch was 48 pt — a tenth of a 430 pt window at 200%
// display scaling, which is the "crawling" this fixes: the app now says how tall a row
// is, and a notch moves one of them.
import { expect, test } from "nsh/test";
import { wheelLineHeight } from "../src/timeline";

const NOTCH_LINES = 3;

/** How far one notch goes, as a share of the window (what the eye compares). */
function notchShare(tile: number, viewport: number): number {
  return (wheelLineHeight(tile, viewport) * NOTCH_LINES) / viewport;
}

test("one notch is one row, or a third of the window when a row is shorter", () => {
  // 100%: 168 pt tiles, a 700 pt window — a row is 176 pt, under a third, so the
  // notch is the third.
  expect(wheelLineHeight(168, 700) * NOTCH_LINES).toBe(234);
  // A tall row (240 pt tiles): the notch is the row itself.
  expect(wheelLineHeight(240, 700) * NOTCH_LINES).toBe(249);
});

test("the same notch covers the same share of the window at 100% and 200%", () => {
  // 200% scaling: the same window is 430 pt tall and shows fewer, smaller tiles.
  const at200 = notchShare(100, 430);
  const at100 = notchShare(168, 700);
  expect(at200).toBeGreaterThan(0.33);
  expect(at200).toBeLessThan(0.35);
  expect(at100).toBeGreaterThan(0.33);
  expect(at100).toBeLessThan(0.35);
  // Well inside the 20% the acceptance asks for.
  expect(Math.abs(at200 - at100) / at100).toBeLessThan(0.2);
});

test("the step stays sane on a tiny window and a huge one", () => {
  // Never below the platform's floor of 16 pt a line (48 a notch), never a jump of
  // more than a screenful.
  expect(wheelLineHeight(40, 200)).toBeGreaterThanOrEqual(16);
  expect(wheelLineHeight(400, 4000) * NOTCH_LINES).toBeLessThanOrEqual(4000);
});
