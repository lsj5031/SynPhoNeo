// The client's motion, in one place: the few moments that move, and nothing else.
//
// The renderer this app runs on gives three honest tools — a CSS transition on a
// `style`, a keyframe motion (`createMotion`), and an animated scroll
// (`scrollTo({ animated })`). It has no layout animation for a view that mounts or
// unmounts (insertions and removals are not animated), so a surface that appears is
// drawn in its place and faded there; nothing here pretends to be a spring.
//
// Durations and curves live in MOTION, so two surfaces cannot drift apart: a press
// and a hover are `state`, a surface arriving is `enter`, the lightbox is `viewer`.
// With the system's "show animations" off every helper answers "no transition" and
// every timer finishes at once, so the same code resolves instantly and correctly.

import { reduceMotion, type ViewStyle } from "nsh";

export type MotionRole =
  /** One control's own state: hover, press, the highlighted row of a list. */
  | "state"
  /** A surface arriving: the month list, an album's grid, the album list coming back. */
  | "enter"
  /** The lightbox growing out of its tile, and shrinking back into it. */
  | "viewer";

/** A curve the renderer's transitions accept: a CSS keyword, or its own bezier form. */
export type MotionCurve = "ease-out" | `cubic-bezier(${string})`;

/** The table. `curve` is CSS, so a transition and a keyframe motion read alike. */
export const MOTION: Record<MotionRole, { ms: number; curve: MotionCurve }> = {
  state: { ms: 120, curve: "ease-out" },
  // Decelerating: it starts fast and settles, which is what an arrival looks like.
  enter: { ms: 160, curve: "cubic-bezier(0.2, 0, 0, 1)" },
  viewer: { ms: 180, curve: "cubic-bezier(0.2, 0, 0, 1)" },
};

/** How far a surface travels as it arrives, in points: a nudge, not a slide. */
export const ENTER_OFFSET = 4;

/** The lightbox's first and last frame: its tile's place, nearly clear. */
export const VIEWER_FROM_OPACITY = 0.15;

/**
 * The black behind the lightbox, as it mounts: a dimming of the grid, not a cut to
 * black. It then deepens over `MOTION.viewer` while the photo grows out of its tile,
 * so the two are one move — recorded at 60 frames a second, the layer used to be
 * black on its first frame and then hold for 50 ms (`docs/motion/`).
 */
export const SCRIM_FROM_OPACITY = 0.12;

/**
 * One frame, in milliseconds. Motion that starts from "away" needs one frame at
 * "away" before it can travel in; this is when the renderer has drawn that frame.
 */
export const FRAME_MS = 24;

/**
 * `properties` change over `role`'s time and curve, or not at all when the user asks
 * for less motion. Pass CSS's own property names: `"transform, opacity"`.
 */
export function transitionTo(properties: string, role: MotionRole): ViewStyle {
  if (reduceMotion()) return { transitionProperty: "none" };
  return {
    transitionProperty: properties,
    transitionDuration: MOTION[role].ms,
    transitionTimingFunction: MOTION[role].curve,
  };
}

/**
 * A surface's arrival: away and clear while `arriving()` is true, in place and whole
 * after it. `travel` is how far it comes from (negative: from above, as a list that
 * drops out of the field it belongs to).
 */
export function enterStyle(arriving: () => boolean, travel: number = ENTER_OFFSET, role: MotionRole = "enter"): ViewStyle {
  if (reduceMotion()) return {};
  const away = arriving();
  return {
    opacity: away ? 0 : 1,
    transform: away && travel !== 0 ? [{ translateY: travel }] : undefined,
    ...transitionTo("transform, opacity", role),
  };
}

/**
 * Runs `done` once `role` has played out — at once under reduced motion, because a
 * state that only half-resolved is worse than one that never moved.
 */
export function afterMotion(role: MotionRole, done: () => void): void {
  if (reduceMotion()) {
    done();
    return;
  }
  setTimeout(done, MOTION[role].ms);
}
