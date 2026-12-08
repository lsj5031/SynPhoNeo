/**
 * Theme v5 runtime entry: the public reader for colors, shape, metrics, surfaces, feedback, motion
 * and control recipes (`docs/theme.md`). The sections live in `runtime/`.
 *
 * Derived from NSH examples/nsh-gallery-ui (Apache-2.0, © Longbridge); modified. See NOTICE.
 */
import type { ResolvedSurfaceEffect, SurfaceUniforms } from "./effects";

export type { ResolvedSurfaceEffect, SurfaceUniforms };

export type {
  AnyColorKey,
  AppTheme,
  ColorExpr,
  CoreColorKey,
  EdgeSpec,
  ElevationScale,
  FaceExpr,
  MaterialSpec,
  Mode,
  ModeOrFlat,
  MotionSpringSpec,
  SpringRole,
  SlotCorner,
  SlotSize,
  SurfaceBendProfile,
  SurfaceEffectKind,
  SurfaceEffectSpec,
  SurfaceMaterial,
  SurfaceOpticsSpec,
  SurfaceRimSpec,
  SurfaceRole,
  SurfaceSample,
  SurfaceSpec,
  ThemeSpec,
  ThemeSwitchKind,
  Tiered,
  TimingSpec,
  ToneColorKey,
  TypeRole,
} from "./schema";

export {
  SURFACE_SHADERS,
  TRANSITION_SHADERS,
  frameUniforms,
  resolveSurfaceEffect,
  resolveTransitionShader,
} from "./effects";
export { CAPSULE_CORNER, CAPSULE_RADIUS, resolveFrameCorners, type FrameCorners } from "./corners";
export { resolveMaterial } from "./materials";

/** L1 axes. `defineTheme` expands them and does not store them on `ThemeSpec`. */
export type {
  ParadigmDensity,
  ParadigmDepth,
  ParadigmFeedback,
  ParadigmMotion,
  ParadigmPatch,
  ParadigmShape,
  ParadigmStroke,
  ThemeParadigm,
} from "./paradigm";
export { expandParadigm } from "./paradigm";

export {
  activeSpec,
  activeTheme,
  currentTheme,
  isDark,
  selectTheme,
  terminal,
  TERMINAL_COLUMN,
  TERMINAL_GAP,
  TERMINAL_ROW,
  tier,
} from "./runtime/state";

export {
  alpha,
  chart,
  colors,
  resolveColor,
  tints,
  type Tone,
  toneColor,
  toneTint,
} from "./runtime/colors";

export {
  buttonCorner,
  controlHeight,
  cornerCurve,
  font,
  header,
  hitTarget,
  iconSize,
  metrics,
  rounded,
  shape,
  stroke,
} from "./runtime/metrics";

export {
  EDGE_WIDTH,
  faceColor,
  fillStyle,
  insetEdge,
  outerEdge,
  type PlatformMaterialProps,
  type ResolvedSurface,
  surface,
  surfaceBody,
  surfaceBorderWidth,
  surfaceHasEdgeLine,
  surfaceIsTranslucent,
  surfaceShadow,
} from "./runtime/surfaces";

export { animate, follow, motion, type Timing } from "./runtime/motion";

export {
  feedback,
  HALO_ALPHA,
  press,
  RING_SEPARATOR,
  type FocusRingOptions,
  type FocusRingValues,
} from "./runtime/feedback";

export {
  control,
  type ResolvedChoiceEdge,
  type ResolvedControlMap,
  type ResolvedEdge,
  type ResolvedSwitchEdge,
} from "./runtime/controls";
