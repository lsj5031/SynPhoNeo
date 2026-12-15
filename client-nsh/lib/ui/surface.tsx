// What a section's surface looks like: the flat section finish, a themed surface and the one
// renderer of its shader, the backdrop blur band, and the inset track a toolbar sits in.
// Derived from NSH examples/nsh-gallery-ui (Apache-2.0, © Longbridge); modified. See NOTICE.

import type { JSX, StyleProp, ViewStyle } from "nsh";
import { Shader, ShaderEffect, shadersAvailable, View } from "nsh";

import {
  CAPSULE_RADIUS,
  colors,
  frameUniforms,
  rounded,
  shape,
  stroke,
  surface,
  surfaceBorderWidth,
  terminal,
  TERMINAL_COLUMN,
  TERMINAL_GAP,
  TERMINAL_ROW,
  type ResolvedSurface,
  type SurfaceRole,
} from "./theme";
import { density } from "./sizes";

/** Options of `sectionSurface`. */
export interface SectionSurfaceOptions {
  /** Padded as a `Card`'s content (`density.pad`: 14 with a pointer, 16 on
   * a touch screen): rows (`listRow`) need it, their hover fill reaching
   * into it. Space other content with a `gap` (`density.gap`). */
  padded?: boolean;
}

/**
 * The flat surface a section's content sits on (a card's): the
 * card finish, one hairline edge, the container corners (`shape.container`). In the terminal a border whose
 * row and column on each side the padding fills out, so the content starts
 * one Cell inside it. Spread it into a view's `style`, then add the layout
 * (`overflow: "hidden"` for content that reaches its edges).
 */
export function sectionSurface(o?: SectionSurfaceOptions): ViewStyle {
  if (terminal) {
    return {
      borderWidth: stroke.hairline,
      borderColor: colors.border,
      paddingVertical: TERMINAL_ROW - 1,
      paddingHorizontal: 2 * TERMINAL_COLUMN - 1,
    };
  }
  const card = surface("card");
  return {
    backgroundColor: card.style.backgroundColor,
    ...rounded(shape.container),
    borderWidth: surfaceBorderWidth(card.style.borderColor as string | undefined),
    borderColor: card.style.borderColor,
    boxShadow: card.style.boxShadow,
    ...(o?.padded ? { padding: density.pad } : {}),
  };
}

/** The Tailwind radius steps a bare `rounded-*` names, on the shared token scale. */
const RADIUS_STEP: Record<string, "small" | "control" | "container" | "modal" | 0> = {
  none: 0,
  xs: "small",
  sm: "small",
  md: "control",
  lg: "control",
  xl: "container",
  "2xl": "modal",
  "3xl": "modal",
};

/** The corners a `rounded-*` side prefix names, in `resolveFrameCorners` order. */
const RADIUS_SIDES: Record<string, readonly number[]> = {
  t: [0, 1],
  r: [1, 2],
  b: [2, 3],
  l: [0, 3],
  tl: [0],
  tr: [1],
  br: [2],
  bl: [3],
};

/** The radius a `rounded-*` value names, or `undefined` for one this library does not read. */
function classRadius(value: string): number | undefined {
  if (value === "full") return CAPSULE_RADIUS;
  if (value === "(--radius-sm)") return shape.small;
  if (value === "(--radius)" || value === "(--radius-md)") return shape.control;
  if (value === "(--radius-lg)") return shape.container;
  if (value === "(--radius-xl)") return shape.modal;
  if (value.startsWith("[") && value.endsWith("]")) {
    const raw = value.slice(1, -1).replace(/px$/, "");
    const points = Number(raw);
    return Number.isFinite(points) ? points : undefined;
  }
  const step = RADIUS_STEP[value];
  if (step === undefined) return undefined;
  return step === 0 ? 0 : shape[step];
}

/**
 * The corner radii a frame's Tailwind `class` and `classList` draw, as the style a shader reads
 * (`resolveFrameCorners`, which `frameUniforms` runs). A later class wins and a variant
 * (`hover:rounded-*`) states no resting corner. `style` still wins over these: a frame lays this
 * before its own style.
 */
function classCornerStyle(
  className?: string,
  classList?: Record<string, boolean | null | undefined>,
): ViewStyle | undefined {
  const corners: (number | undefined)[] = [undefined, undefined, undefined, undefined];
  let stated = false;
  const read = (name: string) => {
    // A variant states the corner only in that state; a bare `rounded` is the theme's base step.
    if (name.includes(":")) return;
    if (name === "rounded") {
      // Tailwind's bare step is the theme's `--radius`, which this library states as the control tier.
      for (let i = 0; i < corners.length; i++) corners[i] = shape.control;
      stated = true;
      return;
    }
    const match = /^rounded(?:-(t|r|b|l|tl|tr|br|bl))?-(.+)$/.exec(name);
    if (!match) return;
    const radius = classRadius(match[2]!);
    if (radius === undefined) return;
    const sides = match[1] ? RADIUS_SIDES[match[1]] : [0, 1, 2, 3];
    if (!sides) return;
    for (const side of sides) corners[side] = radius;
    stated = true;
  };
  for (const name of className?.split(/\s+/) ?? []) if (name) read(name);
  for (const [name, on] of Object.entries(classList ?? {})) if (on) read(name);
  if (!stated) return undefined;
  const style: ViewStyle = {};
  if (corners[0] !== undefined) style.borderTopLeftRadius = corners[0];
  if (corners[1] !== undefined) style.borderTopRightRadius = corners[1];
  if (corners[2] !== undefined) style.borderBottomRightRadius = corners[2];
  if (corners[3] !== undefined) style.borderBottomLeftRadius = corners[3];
  return style;
}

/** Props of `SurfaceFrame`. */
export interface SurfaceFrameProps {
  /** The resolved surface to paint (`surface(role)`). */
  readonly look: ResolvedSurface;
  /** Extra classes on the view. */
  readonly class?: string;
  /** Tailwind classes toggled on the view. */
  readonly classList?: Record<string, boolean | null | undefined>;
  /** The view's style; a caller that wants the surface's own style too puts it first. */
  readonly style?: StyleProp<ViewStyle>;
  /** The view's test id. */
  readonly testID?: string;
  /** Content drawn in the surface. Read once. */
  readonly children?: JSX.Element;
}

/**
 * The one renderer of a resolved surface's GPU effect. An effect that reads its children draws
 * them through `ShaderEffect`; one that reads what is behind the view draws under them; one that
 * reads neither draws under them as a `Shader`. An effect that reads the frame's corner
 * (`liquid-glass`) gets the radii the frame's `style` draws, so its rim follows the drawn corner.
 * Without an effect, in the terminal or wherever shaders are unavailable, the same props paint a
 * plain `View`.
 */
export function SurfaceFrame(props: SurfaceFrameProps) {
  // Read once in the body (`check:ui`); the surface's look is resolved by the caller.
  const kids = props.children;
  const effect = props.look.effect;
  // The shader reads the corner the frame draws; a class states its corner too, and `style` wins.
  const frameStyle: StyleProp<ViewStyle> = [
    classCornerStyle(props.class, props.classList) ?? null,
    props.style ?? null,
  ];
  const { platformProps } = props.look;
  if (effect && shadersAvailable() && !terminal) {
    if (effect.sample === "content") {
      return (
        <ShaderEffect
          source={effect.source}
          uniforms={frameUniforms(effect, frameStyle)}
          maxSampleOffset={effect.maxSampleOffset}
          {...platformProps}
          testID={props.testID}
          class={props.class}
          classList={props.classList}
          style={props.style}
        >
          {kids}
        </ShaderEffect>
      );
    }
    if (effect.sample === "backdrop") {
      return (
        <View
          {...platformProps}
          testID={props.testID}
          class={props.class}
          classList={props.classList}
          style={props.style}
        >
          <ShaderEffect
            source={effect.source}
            uniforms={frameUniforms(effect, frameStyle)}
            maxSampleOffset={effect.maxSampleOffset}
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              pointerEvents: "none",
            }}
          />
          {kids}
        </View>
      );
    }
    return (
      <Shader
        source={effect.source}
        uniforms={frameUniforms(effect, frameStyle)}
        {...platformProps}
        testID={props.testID}
        class={props.class}
        classList={props.classList}
        style={props.style}
      >
        {kids}
      </Shader>
    );
  }
  return (
    <View
      {...platformProps}
      testID={props.testID}
      class={props.class}
      classList={props.classList}
      style={props.style}
    >
      {kids}
    </View>
  );
}

/** Props of `ThemedSurface`. */
export interface ThemedSurfaceProps {
  /** Semantic surface the view paints (`surface(role)`). */
  readonly role: SurfaceRole;
  /** Extra classes on the view. */
  readonly class?: string;
  /** Tailwind classes toggled on the view. */
  readonly classList?: Record<string, boolean | null | undefined>;
  /** Style laid over the surface's own style. */
  readonly style?: StyleProp<ViewStyle>;
  /** The view's test id. */
  readonly testID?: string;
  /** Content drawn in the surface. Read once and passed to whichever view paints it. */
  readonly children?: JSX.Element;
}

/**
 * A view painted with one semantic surface (`SurfaceFrame`). When that surface asks for a GPU
 * effect and this device can draw shaders, the effect samples what its `sample` says; otherwise
 * the same props paint a plain view, including in the terminal and wherever shaders are
 * unavailable.
 */
export function ThemedSurface(props: ThemedSurfaceProps) {
  // Read once in the body (`check:ui`); reactive render reads `surface(role)` on theme switches.
  const kids = props.children;
  return (
    <>
      {() => {
        const s = surface(props.role);
        return (
          <SurfaceFrame
            look={s}
            testID={props.testID}
            class={props.class}
            classList={props.classList}
            style={[s.style, props.style ?? null]}
          >
            {kids}
          </SurfaceFrame>
        );
      }}
    </>
  );
}

/** Options of `ProgressiveBlur`. */
export interface ProgressiveBlurOptions {
  /** Which edge stays sharp. Default `top`. */
  readonly edge?: "top" | "bottom";
  /** Backdrop blur radius in points. Default 20. */
  readonly blur?: number;
  /** Where the mask reaches transparent, as a fraction of the bar. Default 0.68. */
  readonly fadeStop?: number;
}

/**
 * A backdrop blur that fades off one edge: NSH `backdropFilter: blur()` masked by a linear
 * gradient. The mask is opaque at the edge and clear by `fadeStop`, so content under the far
 * side stays sharp. Colors in the gradient are mask coverage, not paint.
 *
 * Private: the band below is the one caller; a section that wants the blur alone gets a
 * `ProgressiveBlur`.
 */
function progressiveBlurStyle(options?: ProgressiveBlurOptions): ViewStyle {
  const edge = options?.edge ?? "top";
  const blur = options?.blur ?? 20;
  const fadeStop = Math.round((options?.fadeStop ?? 0.68) * 100);
  const mask =
    edge === "bottom"
      ? `linear-gradient(to top, black 0%, transparent ${fadeStop}%)`
      : `linear-gradient(to bottom, black 0%, transparent ${fadeStop}%)`;
  return {
    backdropFilter: `blur(${blur}px)`,
    maskImage: mask,
  };
}

/** Props of `ProgressiveBlur`. */
export interface ProgressiveBlurProps extends ProgressiveBlurOptions {
  readonly class?: string;
  readonly style?: StyleProp<ViewStyle>;
  /** The band's test id. */
  readonly testID?: string;
}

/**
 * A non-interactive band of `progressiveBlurStyle` along the top (or bottom) of the nearest
 * positioned ancestor. The terminal draws nothing: a blur there has no backdrop to sample.
 * `style` covers the default band (64 points, pinned to `start` and `end`).
 */
export function ProgressiveBlur(props: ProgressiveBlurProps) {
  if (terminal) return null;
  return (
    <View
      class={props.class}
      testID={props.testID}
      style={[
        {
          pointerEvents: "none",
          position: "absolute",
          start: 0,
          end: 0,
          height: 64,
          ...(props.edge === "bottom" ? { bottom: 0 } : { top: 0 }),
          ...progressiveBlurStyle({ edge: props.edge, blur: props.blur, fadeStop: props.fadeStop }),
        },
        props.style ?? null,
      ]}
    />
  );
}

/** Options of `toolbarTrack`. */
export interface ToolbarTrackOptions {
  /** A column of tools (a `Toolbar`'s `axis="vertical"`). */
  vertical?: boolean;
}

/**
 * The inset track a toolbar or a `ToggleGroup` sits in: its tools in a row
 * (a column when `vertical`) 2 points apart, 3 points inside its edge, on
 * the inset with a hairline edge. A terminal sets each tool as its label
 * two columns apart and wraps a row too narrow for them.
 */
export function toolbarTrack(o?: ToolbarTrackOptions): ViewStyle {
  return {
    flexDirection: o?.vertical ? "column" : "row",
    alignItems: o?.vertical && terminal ? "flex-start" : "center",
    gap: terminal ? TERMINAL_GAP : 2,
    flexWrap: terminal && !o?.vertical ? "wrap" : undefined,
    padding: 3,
    ...rounded(shape.control),
    borderWidth: stroke.control,
    borderColor: colors.line,
    backgroundColor: surface("inset").style.backgroundColor,
  };
}
