/**
 * Built-in WGSL surface and theme-switch shaders.
 *
 * Pure TypeScript and shader source: this file does not import `nsh`, so the CLI, Node and Bun
 * tests can read it. NSH supplies `nsh`, `uniforms`, `sample_content`, `sample_backdrop`,
 * `sample_from` and `sample_to` when it compiles a source.
 *
 * The liquid-glass bevel profile, seven-tap dispersion and rim light are ported from glisse (MIT, ©
 * Kelvin Zhang). See NOTICE.
 */
import type { StyleProp, ViewStyle } from "nsh";

import { resolveFrameCorners, type FrameCorners } from "./corners";
import type {
  Mode,
  SurfaceBendProfile,
  SurfaceEffectKind,
  SurfaceEffectSpec,
  SurfaceOpticsSpec,
  SurfaceSample,
  ThemeSwitchKind,
} from "./schema";

const HASH = /* wgsl */ `
fn hash(p: vec2f) -> f32 {
  let q = bitcast<vec2u>(vec2i(floor(p)));
  var h = (q.x * 1597334677u) ^ (q.y * 3812015801u);
  h = h * 1664525u + 1013904223u;
  h = (h ^ (h >> 16u)) * 2246822519u;
  h = h ^ (h >> 13u);
  return f32(h >> 8u) / 16777216.0;
}`;

const NOISE = /* wgsl */ `${HASH}
fn noise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i), hash(i + vec2f(1.0, 0.0)), u.x),
    mix(hash(i + vec2f(0.0, 1.0)), hash(i + vec2f(1.0, 1.0)), u.x),
    u.y
  );
}`;

/**
 * Built-in surface shaders, keyed by `SurfaceEffectKind`. Every source declares `fn shade(uv: vec2f)
 * -> vec4f`; `liquid-glass` reads the optics in its `struct Uniforms`, the others read `intensity`.
 * `maxSampleOffset` is stated only by a shader whose reach is a constant; `liquid-glass` derives it
 * from its optics.
 */
export const SURFACE_SHADERS: Record<
  SurfaceEffectKind,
  {
    readonly source: string;
    readonly defaultIntensity: number;
    readonly maxSampleOffset?: number;
    readonly sample: SurfaceSample;
    /** The shader reads the frame's corner radii in `uniforms.corner`. */
    readonly readsCorner?: boolean;
  }
> = {
  "liquid-glass": {
    defaultIntensity: 0.35,
    sample: "backdrop",
    readsCorner: true,
    source: /* wgsl */ `
struct Uniforms {
  intensity: f32,
  bevel: f32,
  bend: f32,
  dispersion: f32,
  profile: f32,
  rimWidth: f32,
  rimShine: f32,
  // The frame's corner radii: top-left, top-right, bottom-right, bottom-left in points. A negative
  // one is a capsule and takes half the shorter side, which only the drawn frame knows.
  corner: vec4f,
}

fn corner_radius(p: vec2f, half: vec2f, corners: vec4f) -> f32 {
  let cap = min(half.x, half.y);
  let stated = clamp(corners, vec4f(0.0), vec4f(cap));
  let r = select(stated, vec4f(cap), corners < vec4f(0.0));
  let top = select(r.x, r.y, p.x > 0.0);
  let bottom = select(r.w, r.z, p.x > 0.0);
  return select(top, bottom, p.y > 0.0);
}

fn sd_round_box(p: vec2f, half: vec2f, corners: vec4f) -> f32 {
  let rad = corner_radius(p, half, corners);
  let q = abs(p) - half + vec2f(rad);
  return length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - rad;
}

fn box_normal(p: vec2f, half: vec2f, corners: vec4f) -> vec2f {
  let rad = corner_radius(p, half, corners);
  let q = abs(p) - half + vec2f(rad);
  let outside = max(q, vec2f(0.0));
  let len = length(outside);
  let corner = q.x > 0.0 && q.y > 0.0 && len > 0.0001;
  let along_x = q.x >= q.y;
  let sx = select(-1.0, 1.0, p.x > 0.0);
  let sy = select(-1.0, 1.0, p.y > 0.0);
  let axis = select(vec2f(0.0, sy), vec2f(sx, 0.0), along_x);
  let curved = vec2f((outside.x / max(len, 0.0001)) * sx, (outside.y / max(len, 0.0001)) * sy);
  return select(axis, curved, corner);
}

fn shade(uv: vec2f) -> vec4f {
  let size = max(nsh.size, vec2f(1.0));
  let p = (uv - vec2f(0.5)) * size;
  let sd = sd_round_box(p, size * 0.5, uniforms.corner);
  let inside = smoothstep(0.5, -0.5, sd);
  let nrm = box_normal(p, size * 0.5, uniforms.corner);
  // How far in from the edge this point is, as a share of the bevel: 0 at the rim, 1 at the flat.
  let x = clamp(-sd / max(uniforms.bevel, 0.001), 0.0, 1.0);
  // Convex is glisse's bezel: most of the pull at the very rim, easing to none where the bevel
  // meets the flat. Linear is the smoothstep ramp the shader had before optics were a value.
  let convex = 1.0 - sqrt((2.0 - x) * x);
  let linear = 1.0 - smoothstep(0.0, 1.0, x);
  let bevel = select(linear, convex, uniforms.profile > 0.5) * inside;
  let rim = (1.0 - smoothstep(0.0, max(uniforms.rimWidth, 0.001), -sd)) * inside;

  // Transparent optical rim overlay: leave the center clear so native NSGlassEffectView / CSS
  // backdropFilter and surface fill show through, while refracting and highlighting the bezel.
  let pull = nrm * bevel * uniforms.intensity * uniforms.bend;
  // Seven taps across the bend: red reads the far end, blue the near end, so the rim fringes.
  let spread = pull * uniforms.dispersion;
  let a = sample_backdrop(uv + (pull + spread) / size);
  let b = sample_backdrop(uv + (pull + spread * 0.6667) / size);
  let c = sample_backdrop(uv + (pull + spread * 0.3333) / size);
  let d = sample_backdrop(uv + pull / size);
  let e = sample_backdrop(uv + (pull - spread * 0.3333) / size);
  let f = sample_backdrop(uv + (pull - spread * 0.6667) / size);
  let g = sample_backdrop(uv + (pull - spread) / size);
  let lens = vec3f(
    (a.r + b.r * 0.6667 + c.r * 0.3333) * 0.5,
    (b.g * 0.3333 + c.g * 0.6667 + d.g + e.g * 0.6667 + f.g * 0.3333) / 3.0,
    (e.b * 0.3333 + f.b * 0.6667 + g.b) * 0.5
  );
  let luma = dot(lens, vec3f(0.2126, 0.7152, 0.0722));
  let vivid = clamp(mix(vec3f(luma), lens, 1.0 + uniforms.intensity * 0.45), vec3f(0.0), vec3f(1.0));
  let refract_a = bevel * bevel * uniforms.intensity * 0.55 * d.a;

  let top = clamp(-nrm.y, 0.0, 1.0) * rim;
  let sheen_a = clamp(top * uniforms.intensity * uniforms.rimShine, 0.0, 1.0);
  let edge = smoothstep(1.5, 0.0, abs(sd)) * inside;
  let edge_a = clamp(edge * uniforms.intensity * 0.45, 0.0, 1.0);
  let bottom = clamp(nrm.y, 0.0, 1.0) * bevel;
  let shadow_a = clamp(bottom * uniforms.intensity * 0.22, 0.0, 1.0);

  let light_a = clamp(sheen_a + edge_a, 0.0, 1.0);
  let base_rgb = mix(vivid, vec3f(0.0), shadow_a);
  let base_a = clamp(refract_a + shadow_a, 0.0, 1.0);
  let total_a = clamp(base_a + light_a * (1.0 - base_a), 0.0, 1.0);
  let rgb = select(vec3f(0.0), mix(base_rgb * base_a, vec3f(1.0), light_a) / total_a, total_a > 0.001);
  return vec4f(clamp(rgb, vec3f(0.0), vec3f(1.0)), total_a * inside);
}`,
  },
  "acrylic-noise": {
    defaultIntensity: 0.04,
    sample: "none",
    // Pure grain + 1px specular highlight overlay; backdrop blur & tint live on the host layer.
    maxSampleOffset: 0,
    source: /* wgsl */ `${HASH}
struct Uniforms { intensity: f32 }
fn shade(uv: vec2f) -> vec4f {
  let size = max(nsh.size, vec2f(1.0));
  let grain = hash(uv * nsh.size * max(nsh.scale, 1.0)) - 0.5;
  let px = 1.0 / max(nsh.scale, 1.0);
  let top = smoothstep(px, 0.0, uv.y * size.y);

  let grain_rgb = select(vec3f(0.0), vec3f(1.0), grain > 0.0);
  let grain_a = clamp(abs(grain) * uniforms.intensity * 1.6, 0.0, 1.0);
  let top_a = clamp(top * 0.22, 0.0, 1.0);
  let total_a = clamp(grain_a + top_a * (1.0 - grain_a), 0.0, 1.0);
  let rgb = select(vec3f(0.0), mix(grain_rgb * grain_a, vec3f(1.0), top_a) / total_a, total_a > 0.001);
  return vec4f(clamp(rgb, vec3f(0.0), vec3f(1.0)), total_a);
}`,
  },
  "specular-rim": {
    defaultIntensity: 0.4,
    sample: "none",
    maxSampleOffset: 0,
    source: /* wgsl */ `
struct Uniforms { intensity: f32 }
fn shade(uv: vec2f) -> vec4f {
  let top = smoothstep(0.22, 0.0, uv.y);
  let edge = min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y));
  let rim = smoothstep(0.06, 0.0, edge);
  let bottom = smoothstep(0.76, 1.0, uv.y);

  let light_a = clamp((top * 0.32 + rim * 0.28) * uniforms.intensity, 0.0, 1.0);
  let dark_a = clamp(bottom * uniforms.intensity * 0.22, 0.0, 1.0);
  let total_a = clamp(dark_a + light_a * (1.0 - dark_a), 0.0, 1.0);
  let rgb = select(vec3f(0.0), vec3f(light_a / total_a), total_a > 0.001);
  return vec4f(clamp(rgb, vec3f(0.0), vec3f(1.0)), total_a);
}`,
  },
  "paper-grain": {
    defaultIntensity: 0.03,
    sample: "none",
    maxSampleOffset: 0,
    source: /* wgsl */ `${NOISE}
struct Uniforms { intensity: f32 }
fn shade(uv: vec2f) -> vec4f {
  let p = uv * nsh.size * max(nsh.scale, 1.0);
  let low = noise(p / 42.0);
  let high = noise(p / 3.5);
  let grain = (low - 0.5) * 0.65 + (high - 0.5) * 0.35;
  let warm_rgb = vec3f(0.88, 0.82, 0.72);
  let warm_a = clamp(uniforms.intensity * 0.65, 0.0, 1.0);
  let grain_rgb = select(vec3f(0.25, 0.22, 0.18), vec3f(1.0), grain > 0.0);
  let grain_a = clamp(abs(grain) * uniforms.intensity * 1.4, 0.0, 1.0);
  let total_a = clamp(warm_a + grain_a * (1.0 - warm_a), 0.0, 1.0);
  let rgb = select(vec3f(0.0), (warm_rgb * warm_a * (1.0 - grain_a) + grain_rgb * grain_a) / total_a, total_a > 0.001);
  return vec4f(clamp(rgb, vec3f(0.0), vec3f(1.0)), total_a);
}`,
  },
};

/**
 * Theme-switch shaders for the kinds that are not a plain fade.
 * Every source defines `fn shade(uv: vec2f) -> vec4f` and reads `nsh.progress`, `sample_from` and `sample_to`.
 */
export const TRANSITION_SHADERS: Record<
  Exclude<ThemeSwitchKind, "none" | "fade">,
  { readonly source: string }
> = {
  dissolve: {
    source: /* wgsl */ `${HASH}
fn shade(uv: vec2f) -> vec4f {
  let n = hash(uv * nsh.size * max(nsh.scale, 1.0));
  let edge = mix(-0.06, 1.06, nsh.progress);
  let t = 1.0 - smoothstep(edge - 0.06, edge + 0.06, n);
  return mix(sample_from(uv), sample_to(uv), t);
}`,
  },
  "radial-wipe": {
    source: /* wgsl */ `
fn shade(uv: vec2f) -> vec4f {
  let aspect = nsh.size.x / max(nsh.size.y, 1.0);
  let p = (uv - vec2f(0.5)) * vec2f(aspect, 1.0);
  let d = length(p);
  let max_d = length(vec2f(aspect * 0.5, 0.5));
  let reach = mix(-0.12, max_d, nsh.progress);
  let t = 1.0 - smoothstep(reach, reach + 0.12, d);
  return mix(sample_from(uv), sample_to(uv), t);
}`,
  },
};

/** The uniforms a built-in surface shader reads. `liquid-glass` reads its optics, the others `intensity`. */
export type SurfaceUniforms = {
  readonly intensity: number;
  /** `liquid-glass`: width of the bevel that bends the backdrop, in points. */
  readonly bevel?: number;
  /** `liquid-glass`: how far the bevel pulls the backdrop, in points. */
  readonly bend?: number;
  /** `liquid-glass`: how far red bends past blue, as a fraction of `bend`. */
  readonly dispersion?: number;
  /** `liquid-glass`: `0` for the linear ramp, `1` for the convex bezel. */
  readonly profile?: number;
  /** `liquid-glass`: width of the lit rim, in points. */
  readonly rimWidth?: number;
  /** `liquid-glass`: peak opacity of the rim light in the resolved appearance. */
  readonly rimShine?: number;
  /**
   * `liquid-glass`: the frame's corner radii, top-left to bottom-left (`resolveFrameCorners`).
   * `CAPSULE_CORNER` in a slot is a capsule: half the frame's shorter side.
   */
  readonly corner?: FrameCorners;
};

/** A surface effect ready to hand to a surface renderer (`SurfaceFrame` in `lib/surface`). */
export interface ResolvedSurfaceEffect {
  /** WGSL source (`fn shade`). */
  readonly source: string;
  /** Uniforms the source's `struct Uniforms` reads. */
  readonly uniforms: SurfaceUniforms;
  /** How far, in points, samples may reach outside the view. */
  readonly maxSampleOffset: number;
  /** What the shader reads: its children, what is behind the view, or nothing. */
  readonly sample: SurfaceSample;
  /** The shader reads the frame's corner (`uniforms.corner`); `frameUniforms` fills it in. */
  readonly frameCorner: boolean;
}

/** Optics with every value resolved for one appearance. */
interface ResolvedOptics {
  readonly bevel: number;
  readonly bend: number;
  readonly profile: SurfaceBendProfile;
  readonly dispersion: number;
  readonly rimWidth: number;
  readonly rimShine: number;
}

/**
 * The optics of a `liquid-glass` effect that names none: the shader's original constants. The
 * 0.7-point chroma is `dispersion` as a share of the 4.5-point bend.
 */
const DEFAULT_OPTICS: ResolvedOptics = {
  bevel: 16,
  bend: 4.5,
  profile: "linear",
  dispersion: 0.7 / 4.5,
  rimWidth: 16,
  rimShine: 0.65,
};

/** Fill a `liquid-glass` optics spec's gaps with the shader's defaults and the rim light's mode. */
function resolveOptics(optics: SurfaceOpticsSpec | undefined, mode: Mode): ResolvedOptics {
  return {
    bevel: optics?.bevel ?? DEFAULT_OPTICS.bevel,
    bend: optics?.bend ?? DEFAULT_OPTICS.bend,
    profile: optics?.profile ?? DEFAULT_OPTICS.profile,
    dispersion: optics?.dispersion ?? DEFAULT_OPTICS.dispersion,
    rimWidth: optics?.rim?.width ?? DEFAULT_OPTICS.rimWidth,
    rimShine: optics?.rim?.shine?.[mode] ?? DEFAULT_OPTICS.rimShine,
  };
}

/**
 * Resolve a surface effect spec to shader source and uniforms, or `null` when unset. `mode` picks
 * the rim light a `liquid-glass` effect's per-appearance `shine` names.
 */
export function resolveSurfaceEffect(
  spec: SurfaceEffectSpec | null | undefined,
  mode: Mode,
): ResolvedSurfaceEffect | null {
  if (spec == null) return null;
  const built = SURFACE_SHADERS[spec.kind];
  const intensity = spec.intensity ?? built.defaultIntensity;
  const isCustom = spec.wgsl !== undefined;
  const optics =
    !isCustom && spec.kind === "liquid-glass" ? resolveOptics(spec.optics, mode) : null;
  return {
    source: spec.wgsl ?? built.source,
    uniforms: optics
      ? {
          intensity,
          bevel: optics.bevel,
          bend: optics.bend,
          dispersion: optics.dispersion,
          profile: optics.profile === "convex" ? 1 : 0,
          rimWidth: optics.rimWidth,
          rimShine: optics.rimShine,
        }
      : { intensity },
    // A custom source states its own sample budget (defaulting to 0); built-in glass reads its optics.
    maxSampleOffset: isCustom
      ? (spec.maxSampleOffset ?? 0)
      : optics
        ? Math.ceil(optics.bend * (1 + optics.dispersion))
        : (built.maxSampleOffset ?? 0),
    sample: spec.sample ?? built.sample,
    // A custom source states its own struct, so only the built-in one takes the frame's corner.
    frameCorner: !isCustom && built.readsCorner === true,
  };
}

/**
 * The uniforms a frame hands its shader: the effect's own, and — for an effect whose shader reads
 * the frame's corner — the radii the frame draws. Other effects get their uniforms unchanged.
 */
export function frameUniforms(
  effect: ResolvedSurfaceEffect,
  style: StyleProp<ViewStyle> | undefined,
): SurfaceUniforms {
  return effect.frameCorner
    ? { ...effect.uniforms, corner: resolveFrameCorners(style) }
    : effect.uniforms;
}

/** WGSL for a theme-switch kind, or `null` for `"none"` and `"fade"`. */
export function resolveTransitionShader(kind: ThemeSwitchKind): string | null {
  switch (kind) {
    case "none":
    case "fade":
      return null;
    case "dissolve":
    case "radial-wipe":
      return TRANSITION_SHADERS[kind].source;
    default: {
      const exhaustive: never = kind;
      return exhaustive;
    }
  }
}
