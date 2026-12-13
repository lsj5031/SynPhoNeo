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

import { reduceMotion, type Easing, type MotionSpec, type ViewStyle } from "nsh";

export type MotionRole =
  /** One control's own state: hover, press, the highlighted row of a list. */
  | "state"
  /** A surface arriving: the month list, an album's grid, the album list coming back. */
  | "enter"
  /** The lightbox growing out of its tile, and shrinking back into it. */
  | "viewer";

/** A curve the renderer's transitions accept: a CSS keyword, or its own bezier form. */
export type MotionCurve = "ease-out" | `cubic-bezier(${string})`;

/**
 * The table. `curve` is CSS, so a transition and a keyframe motion read alike;
 * `easing` is the same curve for a motion, which names curves its own way.
 */
/**
 * The one decelerating curve, as CSS writes it: `--ease-out`. A surface that arrives
 * starts fast and settles; nothing in this app runs on the platform's `ease-in`.
 */
export const EASE_OUT = "cubic-bezier(0.23, 1, 0.32, 1)";

/** The one accelerating-then-decelerating curve: `--ease-in-out`, for a thing that travels. */
export const EASE_IN_OUT = "cubic-bezier(0.77, 0, 0.175, 1)";

/** The same curve in a form a motion takes. */
const EASE_OUT_FRAMES: Easing = [0.23, 1, 0.32, 1];

/**
 * The table. `curve` is CSS, so a transition and a keyframe motion read alike;
 * `easing` is the same curve for a motion, which names curves its own way.
 * Durations stay under 300 ms: a state is 120, an arrival 160, the lightbox 180.
 */
export const MOTION: Record<MotionRole, { ms: number; curve: MotionCurve; easing: Easing }> = {
  state: { ms: 120, curve: EASE_OUT, easing: EASE_OUT_FRAMES },
  enter: { ms: 160, curve: EASE_OUT, easing: EASE_OUT_FRAMES },
  viewer: { ms: 180, curve: EASE_OUT, easing: EASE_OUT_FRAMES },
};

/** The lightbox's way back: an exit is faster than the arrival it undoes. */
export const VIEWER_EXIT_MS = 140;

/**
 * The year axis opening: 130 ms, quick enough to read as part of the hover and slow
 * enough not to pop. It is a fade only — the column keeps its width, so no photo moves.
 */
export const AXIS_REVEAL_MS = 130;

/** The axis arriving: opacity from clear to whole, in `AXIS_REVEAL_MS`. */
export function axisFadeFrames(): MotionSpec {
  return { duration: AXIS_REVEAL_MS, easing: MOTION.state.easing, keyframes: { opacity: [0, 1] } };
}

/**
 * The lightbox's move, as keyframes, from its tile (`from`) or back into it.
 *
 * A transition only starts on the frame after the style changes, so the frame the
 * layer mounted showed the photo still at its tile and the window moved on the next
 * two — recorded at 60 frames a second, that was ~50 ms of nothing before the move
 * began (`docs/motion/`). A motion is played, from its first keyframe, in the frame
 * it is asked for, so the first frame a person sees is already travelling.
 */
export function viewerFrames(from: { dx: number; dy: number; scale: number } | null, back: boolean): MotionSpec {
  const tile = from ?? { dx: 0, dy: 0, scale: 1 };
  const start = back ? { x: 0, y: 0, scale: 1 } : { x: tile.dx, y: tile.dy, scale: tile.scale };
  const end = back ? { x: tile.dx, y: tile.dy, scale: tile.scale } : { x: 0, y: 0, scale: 1 };
  return {
    duration: back ? VIEWER_EXIT_MS : MOTION.viewer.ms,
    easing: MOTION.viewer.easing,
    keyframes: {
      // Back: it fades out as it shrinks into the tile, so the tile is what is left.
      opacity: back ? [1, 0] : [VIEWER_FROM_OPACITY, 1],
      translateX: [start.x, end.x],
      translateY: [start.y, end.y],
      scale: [start.scale, end.scale],
    },
  };
}

/** The black behind the lightbox: in over the photo's own time, or out with it. */
export function scrimFrames(back: boolean): MotionSpec {
  return {
    duration: back ? VIEWER_EXIT_MS : MOTION.viewer.ms,
    easing: MOTION.viewer.easing,
    keyframes: { opacity: back ? [1, 0] : [SCRIM_FROM_OPACITY, 1] },
  };
}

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
 * An arrival as keyframes: the same move `enterStyle` describes, but played in the
 * frame it is asked for instead of starting a frame late (see `viewerFrames`).
 */
export function enterFrames(travel: number = ENTER_OFFSET, role: MotionRole = "enter"): MotionSpec {
  return {
    duration: MOTION[role].ms,
    easing: MOTION[role].easing,
    keyframes: { opacity: [0, 1], translateY: [travel, 0] },
  };
}

/**
 * Runs `done` once `role` has played out — at once under reduced motion, because a
 * state that only half-resolved is worse than one that never moved.
 */
export function afterMotion(role: MotionRole, done: () => void, extraMs: number = 0): void {
  if (reduceMotion()) {
    done();
    return;
  }
  setTimeout(done, MOTION[role].ms + extraMs);
}
