// The four states every pressable in the interface shows: a pointer over it, a press in
// progress, the keyboard's focus ring, and disabled. One recipe, so an icon button, a
// folder row, a tile and a month bar segment feel the same under the hand.
//
// Hover and press swap the background color rather than layering a gradient on it: a
// color is what a transition can animate (CSS cannot interpolate a gradient), so the
// 120 ms fade actually fades, and an element that was already filled keeps its fill —
// `shade()` mixes the foreground into it by 7% or 14%, which darkens a light theme and
// lightens a dark one. The focus ring is drawn inside the node (a negative outline
// offset), so a scrolling row or a clipped tile cannot cut it off. Nothing here changes
// a size: only paint, a 0.97 transform and an outline that takes no space.

import { reduceMotion, type ViewStyle } from "nsh";
import { colors, isDark } from "@/lib/ui/theme";
import { MOTION, transitionTo } from "./motion";

/** How much foreground a hovered control takes: 7% of the way to the text color. */
export const HOVER_ALPHA = 0.07;

/** A pressed control takes twice the hover's ink: one step deeper. */
export const PRESS_ALPHA = 0.14;

/** How far a pressed control sinks; it comes back on release. */
export const PRESS_SCALE = 0.97;

/** Every state change, in milliseconds: the motion table's `state` role. */
export const STATE_MS = MOTION.state.ms;

/** The keyboard ring's thickness, in points. */
export const RING_WIDTH = 2;

/** Negative: the ring is drawn inside the node, where nothing can clip it. */
export const RING_OFFSET = -2;

/** A disabled control's content fades to this (and takes no hand cursor). */
export const DISABLED_OPACITY = 0.65;

/** The smallest hit area a control may take, in points: a 24 pt chip still gets presses here. */
export const MIN_HIT = 32;

/**
 * How far past its bounds a control still takes presses: the gap between the tallest
 * compact control (24 pt) and `MIN_HIT`, on every side, so a small button is as easy
 * to hit as an icon button without growing on screen.
 */
export const TOUCH_SLOP = (MIN_HIT - 24) / 2;

/** The properties a state change animates. */
const STATE_PROPERTIES = "background-color, opacity, transform";

/** The transition a control's states take: the same table as every other surface. */
export function stateTransition(): ViewStyle {
  return transitionTo(STATE_PROPERTIES, "state");
}

/**
 * `base` mixed `amount` of the way to the foreground: the hover and press tints, made
 * from the theme's own colors. `transparent` as the base is the plain wash.
 */
export function shade(base: string, amount: number, ink: string = colors.foreground): string {
  // One decimal, written by hand: `alpha()` would put 7.000000000000001% in the CSS.
  const percent = (value: number) => Math.round(value * 1000) / 10;
  if (base === "transparent") return `color-mix(in srgb, ${ink} ${percent(amount)}%, transparent)`;
  return `color-mix(in srgb, ${base} ${percent(1 - amount)}%, ${ink})`;
}

/** The wash a pointer resting on a control leaves. */
export function hoverLook(base: string = "transparent", ink?: string): ViewStyle {
  return { backgroundColor: shade(base, HOVER_ALPHA, ink) };
}

/** The deeper wash of a press, and the sink that comes back up on release. */
export function pressLook(base: string = "transparent", ink?: string): ViewStyle {
  const style: ViewStyle = { backgroundColor: shade(base, PRESS_ALPHA, ink) };
  if (!reduceMotion() && PRESS_SCALE < 1) style.transform = [{ scale: PRESS_SCALE }];
  return style;
}

/** The keyboard's ring, in the theme's ring color, drawn inside the node. */
export function focusLook(ring: string = colors.ring): ViewStyle {
  return {
    outlineStyle: "solid",
    outlineWidth: RING_WIDTH,
    outlineColor: ring,
    outlineOffset: RING_OFFSET,
  };
}

/**
 * The app's one elevation: the panels that float over the page (the palette, the
 * tooltips, the account picker). Light mode only — a dark surface separates by its own
 * lightness, and a shadow there only smudges. 24 pt blur, 8% black.
 */
export function floatingShadow(): ViewStyle {
  if (isDark()) return {};
  return { boxShadow: "0 8px 24px rgba(0, 0, 0, 0.08)" };
}

/** A disabled control: its content faded, and no pointing hand (it cannot be pressed). */
export function disabledLook(): ViewStyle {
  return { opacity: DISABLED_OPACITY, cursor: "default" };
}

/** The base of a pressable: the hand over it, and the 120 ms transition of its states. */
export function statefulBase(base: string = "transparent"): ViewStyle {
  return {
    backgroundColor: base,
    cursor: "pointer",
    ...stateTransition(),
  };
}
