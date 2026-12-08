/**
 * Elevation, the semantic surface layers, the edge shadows they draw, and resolved faces.
 *
 * Derived from NSH examples/nsh-gallery-ui (Apache-2.0, © Longbridge); modified. See NOTICE.
 */
import type { BackdropMaterial, MacOsBackdrop, ViewStyle, WindowsBackdropMaterial } from "nsh";
import { reduceMotion } from "nsh";

import { resolveSurfaceEffect, type ResolvedSurfaceEffect } from "../effects";
import { resolveMaterial, type ResolvedMaterial } from "../materials";
import type {
  ElevationScale,
  FaceExpr,
  Mode,
  ModeOrFlat,
  ShadowExpr,
  ShadowPart,
  SurfaceLayer,
  SurfaceRole,
  SurfaceSpec,
} from "../schema";
import { colors, resolveColor, resolveTokenAliases } from "./colors";
import { snapStroke, stroke } from "./metrics";
import { activeSpec, cache, isDark, readMode, terminal } from "./state";

/** Default edge width in points for the rail/knob edge shadow helpers: one point, on whole device pixels. */
export const EDGE_WIDTH = 1;

export type ElevationLevel = "sm" | "md" | "lg" | "xl";

/** Active appearance shadow scale. */
export function elevationScale(): ElevationScale {
  const m = cache();
  if (m.scale === undefined) {
    const scale = activeSpec().elevation;
    m.scale = isDark() ? scale.dark : scale.light;
  }
  return m.scale;
}

/** Single shadow step (`sm | md | lg | xl`), or `"none"`. */
export function elevation(level: ElevationLevel): string {
  const m = cache();
  const cached = m.elevations.get(level);
  if (cached !== undefined) return cached;
  const value = elevationScale()[level] ?? "none";
  m.elevations.set(level, value);
  return value;
}

export function resolveShadow(shadow: ShadowExpr | undefined): string | undefined {
  if (shadow === undefined) return undefined;
  if (shadow === null) return "none";
  if (typeof shadow === "string") {
    if (shadow in elevationScale()) {
      return elevationScale()[shadow as ShadowPart] ?? "none";
    }
    return resolveTokenAliases(shadow);
  }
  const scale = elevationScale();
  const parts = shadow
    .map((part) => scale[part])
    .filter((s): s is string => typeof s === "string" && s.length > 0);
  return parts.length > 0 ? parts.join(", ") : "none";
}

export interface PlatformMaterialProps {
  readonly ios?: { backdropMaterial: BackdropMaterial };
  readonly windows?: { backdrop: { material: WindowsBackdropMaterial } };
  readonly macos?: { readonly backdrop: MacOsBackdrop };
  readonly android?: { elevation?: number };
}

export interface ResolvedSurface {
  readonly style: ViewStyle;
  readonly ink: string;
  readonly platformProps: PlatformMaterialProps;
  /** GPU surface shader, or `null` in the terminal, under reduced motion, or when the layer asks for none. */
  readonly effect: ResolvedSurfaceEffect | null;
}

function backdropFilterFor(resolved: ResolvedMaterial): string {
  const blur = `blur(${resolved.blur}px)`;
  if (resolved.saturate === undefined) return blur;
  return `${blur} saturate(${Math.round(resolved.saturate * 100)}%)`;
}

export function compileSurfaceLayer(layer: SurfaceLayer): ResolvedSurface {
  const m = cache();
  const cached = m.layers.get(layer);
  if (cached !== undefined) return cached;
  const out = compileSurfaceLayer0(layer);
  m.layers.set(layer, out);
  return out;
}

/** The sides whose stroke differs from `border`, as the border colors that draw them. */
export type EdgeSides = {
  readonly borderTopColor?: string;
  readonly borderBottomColor?: string;
};

/**
 * The sides a layer states apart from `border`, as border colors. A side equal to `border` (or
 * transparent, which draws nothing) is left out.
 */
export function edgeSides(layer: SurfaceLayer): EdgeSides {
  const border = resolveColor(layer.border);
  const out: { borderTopColor?: string; borderBottomColor?: string } = {};
  const side = (expr: SurfaceLayer["borderTop"], key: "borderTopColor" | "borderBottomColor") => {
    const color = resolveColor(expr);
    if (color === null || color === "transparent" || color === border) return;
    out[key] = color;
  };
  side(layer.borderTop, "borderTopColor");
  side(layer.borderBottom, "borderBottomColor");
  return out;
}

interface CompileOptions {
  /** Draw the bevel: a top or bottom side in a color other than the border. Default `true`. */
  readonly sides?: boolean;
  /** Draw the elevation: the layer's shadow and Android elevation. Default `true`. */
  readonly elevation?: boolean;
}

function compileSurfaceLayer0(layer: SurfaceLayer, options: CompileOptions = {}): ResolvedSurface {
  const { sides = true, elevation = true } = options;
  const style: ViewStyle = {};
  const bg = resolveColor(layer.background);
  if (bg !== null) style.backgroundColor = bg;
  if (layer.gradient) style.backgroundImage = resolveTokenAliases(layer.gradient);
  const boxShadow = elevation ? resolveShadow(layer.shadow) : undefined;
  if (boxShadow !== undefined) style.boxShadow = boxShadow;
  const border = resolveColor(layer.border);
  if (border !== null) style.borderColor = border;
  if (sides) Object.assign(style, edgeSides(layer));

  const resolved = layer.material ? resolveMaterial(layer.material) : undefined;
  // A string is a hand-written filter. `null` clears an inherited one and still lets a material
  // generate `blur()` / `saturate()`. `undefined` does the same when a material is present.
  if (typeof layer.backdropFilter === "string") {
    style.backdropFilter = layer.backdropFilter;
  } else if (resolved) {
    style.backdropFilter = backdropFilterFor(resolved);
  }
  // The layer's fill is its one colour on every backend: `backgroundColor` is drawn under the native
  // glass, and the glass keeps the system's own tint. Passing the fill as `glassTintColor` as well
  // applies it twice on iOS, which honours the tint's alpha.
  if (resolved?.glassEffect !== undefined) style.glassEffect = resolved.glassEffect;
  if (resolved?.specular) {
    const specColor = resolveColor(resolved.specular);
    if (specColor) {
      const highlight = `inset 0 1px 0 ${specColor}`;
      const existing = style.boxShadow;
      if (typeof existing === "string" && existing !== "none") {
        style.boxShadow = `${highlight}, ${resolveTokenAliases(existing)}`;
      } else if (Array.isArray(existing)) {
        style.boxShadow = [{ x: 0, y: 1, color: specColor, inset: true }, ...existing];
      } else {
        style.boxShadow = highlight;
      }
    }
  }

  const ink = resolveColor(layer.foreground) ?? colors.foreground;
  const platformProps: PlatformMaterialProps = {
    ...(resolved?.props.ios ? { ios: resolved.props.ios } : {}),
    ...(resolved?.props.windows ? { windows: resolved.props.windows } : {}),
    ...(resolved?.props.macos ? { macos: resolved.props.macos } : {}),
    ...(elevation && typeof layer.elevation === "number"
      ? { android: { elevation: layer.elevation } }
      : {}),
  };
  const effect =
    terminal || reduceMotion()
      ? null
      : resolveSurfaceEffect(layer.effect, isDark() ? "dark" : "light");

  return { style, ink, platformProps, effect };
}

export function mergeSurfaceSpec(spec: SurfaceSpec): SurfaceLayer {
  const m = cache();
  const cached = m.merged.get(spec);
  if (cached !== undefined) return cached;
  const mode: Mode = isDark() ? "dark" : "light";
  const merged = { ...spec, ...spec[mode] };
  m.merged.set(spec, merged);
  return merged;
}

/** Resolve one named semantic surface (`card`, `raised`, `inset`, `overlay`, `modal`, `inverse`, `glass`, `accent`, `fill`, ...). */
export function surface(role: SurfaceRole): ResolvedSurface {
  const m = cache();
  const cached = m.surfaces.get(role);
  if (cached !== undefined) return cached;
  const out = compileSurfaceLayer(mergeSurfaceSpec(activeSpec().surfaces[role]));
  m.surfaces.set(role, out);
  return out;
}

/**
 * A surface's body: its fill, edge, corner and material without the elevation that lifts it (its
 * shadow and Android elevation; a material's own highlight stays). What a palette laid inline on a
 * page wears (`Command`), while the dialog or popover that floats it wears `surface(role)` whole,
 * so the shadow is drawn once.
 */
export function surfaceBody(role: SurfaceRole): ResolvedSurface {
  const m = cache();
  const cached = m.bodies.get(role);
  if (cached !== undefined) return cached;
  const out = compileSurfaceLayer0(mergeSurfaceSpec(activeSpec().surfaces[role]), {
    elevation: false,
  });
  m.bodies.set(role, out);
  return out;
}

/**
 * A surface's shadow alone: its own shadow and highlight, without the sides its `borderTop` /
 * `borderBottom` draw. What a control rests in as its shade (`field.shade`, `button.shade`, ...).
 */
export function surfaceShadow(role: SurfaceRole): ViewStyle["boxShadow"] {
  const m = cache();
  if (m.shadows.has(role)) return m.shadows.get(role);
  const out = compileSurfaceLayer0(mergeSurfaceSpec(activeSpec().surfaces[role]), {
    sides: false,
  }).style.boxShadow;
  m.shadows.set(role, out);
  return out;
}

/** Whether a surface draws a bevel: a top or bottom side in a color other than its `border`. */
export function surfaceHasEdgeLine(role: SurfaceRole): boolean {
  const m = cache();
  const cached = m.edgeFlags.get(role);
  if (cached !== undefined) return cached;
  const out = Object.keys(edgeSides(mergeSurfaceSpec(activeSpec().surfaces[role]))).length > 0;
  m.edgeFlags.set(role, out);
  return out;
}

/**
 * Whether a surface asks for a material: its fill shows what is behind it through a glass or a blur.
 * The terminal draws no material, so no surface is translucent there.
 */
export function surfaceIsTranslucent(role: SurfaceRole): boolean {
  const m = cache();
  const cached = m.translucentFlags.get(role);
  if (cached !== undefined) return cached;
  const out = !terminal && mergeSurfaceSpec(activeSpec().surfaces[role]).material != null;
  m.translucentFlags.set(role, out);
  return out;
}

/** Width in points for a surface border (`0` when `"transparent"` or absent, else `stroke.hairline`). */
export function surfaceBorderWidth(borderColor: string | undefined): number {
  return !borderColor || borderColor === "transparent" ? 0 : stroke.hairline;
}

/** Resolved progress/slider run gradient + fallback solid background. */
export function fillStyle(): ViewStyle {
  const fill = surface("fill").style;
  if (fill.backgroundImage) {
    return fill.backgroundColor
      ? { backgroundColor: fill.backgroundColor, backgroundImage: fill.backgroundImage }
      : { backgroundImage: fill.backgroundImage };
  }
  if (typeof fill.backgroundColor !== "string") return {};
  return {
    backgroundImage: `linear-gradient(180deg, ${fill.backgroundColor} 0%, ${fill.backgroundColor} 100%)`,
  };
}

function edgeShadow(
  borderColor: string | undefined,
  boxShadow: string | undefined,
  width: number,
  inset: boolean,
): string {
  const line =
    borderColor && borderColor !== "transparent"
      ? `${inset ? "inset " : ""}0 0 0 ${snapStroke(width)}px ${borderColor}`
      : undefined;
  const shade = boxShadow && boxShadow !== "none" ? boxShadow : undefined;
  const parts = [line, shade].filter((p): p is string => p !== undefined);
  return parts.length === 0 ? "none" : parts.join(", ");
}

export function optionalEdgeShadow(
  borderColor: string | undefined,
  boxShadow: string | undefined,
  width: number,
): string | undefined {
  const resolved = edgeShadow(borderColor, boxShadow, width, true);
  return resolved === "none" ? undefined : resolved;
}

/** Hairline inset shadow line inside a rail's own `boxShadow`. */
export function insetEdge(
  borderColor: string | undefined,
  boxShadow: string | undefined,
  width = EDGE_WIDTH,
): string {
  return edgeShadow(borderColor, boxShadow, width, true);
}

/** Hairline outer shadow line around a handle's `boxShadow`. */
export function outerEdge(
  borderColor: string | undefined,
  boxShadow: string | undefined,
  width = EDGE_WIDTH,
): string {
  return edgeShadow(borderColor, boxShadow, width, false);
}

/** Resolved face for a control slot (`style` when surface or color, plus resolved `backgroundColor` & `borderColor` & `ink`). */
export interface ResolvedFace {
  readonly kind: "surface" | "color";
  readonly style: ViewStyle;
  readonly color: string;
  readonly borderColor?: string;
  readonly ink?: string;
}

export function resolveFaceExpr(expr: FaceExpr | "none" | null | undefined): ResolvedFace | null {
  if (expr === undefined || expr === null || expr === "none") return null;
  if (typeof expr === "object" && "surface" in expr) {
    const s = surface(expr.surface);
    return {
      kind: "surface",
      style: s.style,
      color: (s.style.backgroundColor as string | undefined) ?? "transparent",
      borderColor: s.style.borderColor as string | undefined,
      ink: s.ink,
    };
  }
  const color = resolveColor(expr);
  if (color === null) return null;
  return { kind: "color", style: { backgroundColor: color }, color };
}

/** A face's fill alone (`{ surface }` takes that surface's background). */
function resolveFaceFill(expr: FaceExpr | "none" | null | undefined): string | null {
  return resolveFaceExpr(expr)?.color ?? null;
}

/**
 * A face expression's fill as a CSS color, at the active appearance: `{ surface }` takes the
 * surface's background, `"none"` and `null` are `null`.
 */
export function faceColor(expr: ModeOrFlat<FaceExpr | "none">): string | null {
  return resolveFaceFill(readMode(expr));
}

/** An edge's stroke: its `borderColor` and the sides a surface states apart from it. */
export function resolveEdge(expr: FaceExpr): ({ borderColor: string } & EdgeSides) | null {
  if (typeof expr === "object" && "surface" in expr) {
    const layer = mergeSurfaceSpec(activeSpec().surfaces[expr.surface]);
    return { borderColor: resolveColor(layer.border) ?? "transparent", ...edgeSides(layer) };
  }
  const color = resolveColor(expr);
  return color === null ? null : { borderColor: color };
}
