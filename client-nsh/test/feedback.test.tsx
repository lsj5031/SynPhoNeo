// The four states of a pressable, as arithmetic: the hover and press tints are the
// theme's foreground mixed in by 7% and 14%, the press also sinks to 0.98, the ring is
// 2 pt drawn inside the node, and everything changes over 120 ms. No app and no window:
// these are the styles the widgets spread.
import { expect, test } from "nsh/test";
import {
  DISABLED_OPACITY,
  disabledLook,
  focusLook,
  HOVER_ALPHA,
  hoverLook,
  PRESS_ALPHA,
  PRESS_SCALE,
  pressLook,
  RING_OFFSET,
  RING_WIDTH,
  shade,
  STATE_MS,
  statefulBase,
} from "../src/feedback";

// The ink a test passes, so the assertion does not depend on a theme being loaded.
const INK = "#000000";
const RING = "#1155cc";

test("hover takes 7% of the foreground and leaves a filled face's own colour", () => {
  expect(HOVER_ALPHA).toBe(0.07);
  const wash = hoverLook("transparent", INK).backgroundColor;
  expect(wash).toContain("7%");
  expect(wash).toContain(INK);
  // A selected control keeps its colour: the shade is that colour mixed with the ink.
  expect(shade("#ff8800", HOVER_ALPHA, INK)).toBe("color-mix(in srgb, #ff8800 93%, #000000)");
});

test("a press is one step deeper and sinks to 0.97", () => {
  expect(PRESS_ALPHA).toBe(0.14);
  expect(PRESS_SCALE).toBe(0.97);
  const pressed = pressLook("transparent", INK);
  expect(pressed.backgroundColor).toContain("14%");
  expect(pressed.transform).toEqual([{ scale: 0.97 }]);
  // A filled face is mixed, not replaced, so a selected chip does not lose its colour.
  expect(shade("#ff8800", PRESS_ALPHA, INK)).toBe("color-mix(in srgb, #ff8800 86%, #000000)");
});

test("the keyboard ring is 2 pt, drawn inside the node so nothing clips it", () => {
  expect(RING_WIDTH).toBe(2);
  expect(RING_OFFSET).toBe(-2);
  const ring = focusLook(RING);
  expect(ring.outlineWidth).toBe(2);
  expect(ring.outlineOffset).toBe(-2);
  expect(ring.outlineStyle).toBe("solid");
  expect(ring.outlineColor).toBe(RING);
});

test("states change over 120 ms and never move the layout", () => {
  expect(STATE_MS).toBe(120);
  const base = statefulBase();
  expect(base.transitionDuration).toBe(120);
  // The one decelerating curve the app owns, not the platform's keyword.
  expect(base.transitionTimingFunction).toBe("cubic-bezier(0.23, 1, 0.32, 1)");
  expect(String(base.transitionProperty)).toContain("background-color");
  expect(String(base.transitionProperty)).toContain("transform");
  expect(base.cursor).toBe("pointer");
  // Paint, a transform and an outline only: no width, padding, margin or border, which
  // would make a pressed or focused control jump.
  const keys = Object.keys(base);
  for (const layout of ["width", "height", "padding", "margin", "borderWidth", "borderColor"]) {
    expect(keys).not.toContain(layout);
  }
  for (const look of [hoverLook("transparent", INK), pressLook("transparent", INK), focusLook(RING)]) {
    for (const layout of ["width", "height", "padding", "margin", "borderWidth"]) {
      expect(Object.keys(look)).not.toContain(layout);
    }
  }
});

test("disabled fades the content and takes the hand away", () => {
  const look = disabledLook();
  expect(look.opacity).toBe(DISABLED_OPACITY);
  // Faded, but the label still clears 4.5:1 on the primary and secondary fills (light and dark).
  expect(look.opacity).toBeGreaterThanOrEqual(0.6);
  expect(look.opacity).toBeLessThan(0.75);
  expect(look.cursor).toBe("default");
});
