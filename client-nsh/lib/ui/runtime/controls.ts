/**
 * The 14 control recipes, resolved from the active spec by a typed resolver per slot.
 *
 * Derived from NSH examples/nsh-gallery-ui (Apache-2.0, © Longbridge); modified. See NOTICE.
 */
import type { ViewStyle } from "nsh";

import type { ColorExpr, ControlsSpec, ModeOrFlat, SlotSize } from "../schema";
import { colors, resolveColor, resolveTokenAliases, tints } from "./colors";
import { buttonCorner, resolveCorner, shape, snapStroke, stroke } from "./metrics";
import { activeSpec, cache, readMode, readTiered } from "./state";
import {
  type EdgeSides,
  faceColor,
  optionalEdgeShadow,
  resolveEdge,
  resolveFaceExpr,
  resolveShadow,
  surfaceShadow,
} from "./surfaces";

function resolveBoxSize(
  raw: SlotSize | { readonly pointer: SlotSize; readonly touch: SlotSize },
  fallback?: readonly [number, number],
): readonly [number, number] {
  const val = readTiered(raw);
  if (val === "same") {
    if (!fallback) throw new Error("`same` size requires a resting knob size");
    return fallback;
  }
  return typeof val === "number" ? [val, val] : val;
}

/**
 * A color expression as a Tailwind arbitrary color, so the class itself names the active
 * palette's color. The resolver already applies the theme's tint alpha and aliases, and its
 * result is read from the token table, so switching the palette re-tints every row that wears it.
 * Underscores stand in for the spaces an arbitrary class cannot hold.
 */
function paintClass(
  color: ModeOrFlat<ColorExpr>,
  variant: "bg" | "border",
  state: "focus" | "hover",
): string {
  const resolved = resolveColor(color) ?? colors.brand;
  return `${state}:${variant}-[color:${resolved.replace(/\s+/g, "_")}]`;
}

/**
 * A resolved stroke color as a Tailwind arbitrary border class: every resolved value is a color
 * the class can name, a palette token's value and an `oklch()` literal alike. `null` draws
 * `transparent`. Underscores stand in for the spaces an arbitrary class cannot hold.
 */
function edgeClass(color: string | null, side: "all" | "bottom"): string {
  if (color === null) return side === "bottom" ? "border-b-transparent" : "border-transparent";
  const utility = side === "bottom" ? "border-b" : "border";
  return `${utility}-[color:${color.replace(/\s+/g, "_")}]`;
}

/** Resolved edge width and stroke color; `color: null` draws no edge. */
export interface ResolvedEdge {
  readonly width: number;
  readonly color: string | null;
}

/** The choice's edge in both states: the disabled box states its own or draws none. */
export interface ResolvedChoiceEdge extends ResolvedEdge {
  readonly disabledColor: string | null;
}

/** The switch's edge: one color, a width per state. */
export interface ResolvedSwitchEdge {
  readonly off: number;
  readonly on: number;
  readonly color: string | null;
}

/**
 * Strongly typed reactive reader for every control group in `controls` (`docs/theme.md`).
 */
export function control<K extends keyof ResolvedControlMap>(name: K): ResolvedControlMap[K] {
  const m = cache();
  const cached = m.controls[name];
  if (cached !== undefined) return cached;
  const out = RESOLVERS[name](activeSpec().controls);
  m.controls[name] = out;
  return out;
}

type ResolverMap = {
  readonly [K in keyof ResolvedControlMap]: (controls: ControlsSpec) => ResolvedControlMap[K];
};

const RESOLVERS: ResolverMap = {
  button(c) {
    const b = c.button;
    const shadeStyle = b.shade === "none" ? "none" : (surfaceShadow(b.shade) ?? "none");
    const secFace = resolveFaceExpr(readMode(b.secondary.face));
    const secEdge = b.secondary.edge === "none" ? null : resolveEdge(b.secondary.edge);
    const outFace = resolveFaceExpr(readMode(b.outline.face));
    const outEdge = resolveEdge(b.outline.edge) ?? { borderColor: colors.border };
    const edgeStyle = (e: { borderColor: string } & EdgeSides): ViewStyle => ({ ...e });
    const selFace = resolveFaceExpr(b.selected.face);
    const desEdge = b.destructive.edge === "none" ? null : resolveColor(b.destructive.edge);
    return {
      corner: buttonCorner,
      shadow: shadeStyle,
      selected: {
        style: {
          borderColor: "transparent",
          boxShadow: "none",
          ...(selFace?.style ?? {}),
        } satisfies ViewStyle,
        ink: resolveColor(b.selected.ink) ?? colors.primaryForeground,
      },
      secondary: {
        style: {
          ...(secFace?.style ?? {}),
          ...(secEdge ? edgeStyle(secEdge) : { borderColor: "transparent" }),
          boxShadow: shadeStyle,
        } satisfies ViewStyle,
      },
      outline: { face: outFace?.color ?? null, edge: edgeStyle(outEdge) },
      outlineEdge: outEdge.borderColor,
      destructive: {
        edge: desEdge,
        style: {
          backgroundColor: tints.destructive,
          borderColor: desEdge ?? "transparent",
          ...(b.shade === "none" ? {} : { boxShadow: shadeStyle }),
        } satisfies ViewStyle,
        ink: colors.destructive,
      },
    };
  },
  badge(c) {
    const f = c.badge.field;
    return {
      corner: resolveCorner(c.badge.corner),
      field: {
        corner: resolveCorner(f.corner),
        ground: resolveColor(f.ground),
        edge: resolveColor(f.edge),
      },
    };
  },
  field(c) {
    const f = c.field;
    const edges = f.edge.sides ? ("all" as const) : ("bottom" as const);
    const sideColor = edges === "all" ? (resolveColor(f.edge.color) ?? colors.input) : null;
    const bottomColor = resolveColor(f.edge.bottom) ?? colors.input;
    return {
      trigger: f.trigger,
      edges,
      width: stroke.control,
      radius: shape.control,
      // Structural rule: underline fields always have flat bottom corners (0).
      bottomRadius: edges === "bottom" ? 0 : shape.control,
      sideColor,
      sideClass: edgeClass(sideColor, "all"),
      bottomColor,
      bottomClass: edgeClass(bottomColor, "bottom"),
      ground: resolveColor(f.ground) ?? colors.card,
      hoverGround: resolveColor(f.hover.ground),
      focusGround: resolveColor(f.focus.ground),
      shadow: f.shade === "none" ? "none" : (surfaceShadow(f.shade) ?? "none"),
      focusLine: f.focus.line,
      focusWidth: f.focus.width,
      focusUsesRing: f.focus.color === "ring",
    };
  },
  choice(c) {
    const ch = c.choice;
    const size = readTiered(ch.size);
    const box = readTiered(ch.box);
    const corner = resolveCorner(readTiered(ch.corner));
    const edgeColor = resolveColor(ch.edge.color);
    // An edge the theme leaves out is the enabled one; `"none"` is a disabled box with no edge.
    const disabledColor =
      ch.edge.disabled === undefined ? edgeColor : resolveColor(ch.edge.disabled);
    const checkedFace = resolveFaceExpr(ch.checked.face);
    const radioCheckedFace = resolveFaceExpr(ch.radioChecked.face);
    return {
      size,
      box,
      corner,
      cell: resolveCorner(ch.cell),
      face: faceColor(ch.face),
      shadow: ch.shade === "none" ? "none" : (surfaceShadow(ch.shade) ?? "none"),
      edge: {
        width: edgeColor === null ? 0 : snapStroke(readTiered(ch.edge.width)),
        color: edgeColor,
        disabledColor,
      },
      checkedStyle: checkedFace?.style ?? null,
      radioCheckedStyle: radioCheckedFace?.style ?? null,
    };
  },
  indicator(c) {
    const dot = c.indicator;
    const edgeColor = dot.edge === undefined ? null : resolveColor(dot.edge.color);
    const inset = readTiered(dot.inset);
    const hover = readTiered(dot.hover ?? dot.inset);
    const pressed = readTiered(dot.pressed ?? dot.inset);
    return {
      inset,
      hover,
      pressed,
      // The dot a host of this container draws: the container less twice each ring, floored at 0.
      dot(container: number) {
        const size = (ring: number) => Math.max(0, container - 2 * ring);
        return { size: size(inset), hover: size(hover), pressed: size(pressed) };
      },
      edge:
        dot.edge === undefined || edgeColor === null
          ? null
          : { width: snapStroke(readTiered(dot.edge.width)), color: edgeColor },
      color: dot.color === undefined ? null : resolveColor(dot.color),
    };
  },
  switch(c) {
    const sw = c.switch;
    const track = readTiered(sw.track);
    const smallTrack = readTiered(sw.small.track);
    const smallKnob = resolveBoxSize(sw.small.knob);
    const knob = resolveBoxSize(sw.knob.size);
    const knobOn = resolveBoxSize(sw.knob.on, knob);
    const knobPressed = resolveBoxSize(sw.knob.pressed, knob);
    const knobHover = resolveBoxSize(sw.knob.hover ?? "same", knob);
    const shadow = resolveShadow(sw.knob.shadow);
    const buildKnobStyle = (checked: boolean): ViewStyle => {
      const bg = resolveColor(
        checked && sw.knob.checkedBackground ? sw.knob.checkedBackground : sw.knob.background,
      );
      const border = resolveColor(
        checked && sw.knob.checkedBorder ? sw.knob.checkedBorder : sw.knob.border,
      );
      const grad =
        checked && sw.knob.checkedGradient !== undefined
          ? sw.knob.checkedGradient
          : sw.knob.gradient;
      const resolvedGrad = readMode(grad ?? null);
      return {
        ...(bg !== null ? { backgroundColor: bg } : {}),
        ...(border !== null ? { borderColor: border } : {}),
        backgroundImage: resolvedGrad ? resolveTokenAliases(resolvedGrad) : "none",
        ...(shadow !== undefined ? { boxShadow: shadow } : {}),
      };
    };
    const offStyle = buildKnobStyle(false);
    const onStyle = buildKnobStyle(true);
    return {
      width: track[0],
      height: track[1],
      smallWidth: smallTrack[0],
      smallHeight: smallTrack[1],
      trackOffFace: faceColor(sw.trackOffFace) ?? colors.muted,
      edge: {
        off: snapStroke(readTiered(sw.edge.off)),
        on: snapStroke(readTiered(sw.edge.on)),
        color: sw.edge.color === "none" ? null : resolveColor(sw.edge.color),
      },
      knobWidth: knob[0],
      knobHeight: knob[1],
      knobSmallWidth: smallKnob[0],
      knobSmallHeight: smallKnob[1],
      knobOnWidth: knobOn[0],
      knobOnHeight: knobOn[1],
      knobPressedWidth: knobPressed[0],
      knobPressedHeight: knobPressed[1],
      knobHoverWidth: knobHover[0],
      knobHoverHeight: knobHover[1],
      knobPressedOpacity: sw.knob.pressedOpacity ?? 1,
      knobStyle: (checked: boolean): ViewStyle => (checked ? onStyle : offStyle),
    };
  },
  rail(c) {
    const r = c.rail;
    const grooveColor = faceColor(r.face) ?? colors.muted;
    const shadeShadow = r.shade === "none" ? "none" : (surfaceShadow(r.shade) ?? "none");
    const edgeColor = r.edge.color === "none" ? null : resolveColor(r.edge.color);
    return {
      face: grooveColor,
      shadow: optionalEdgeShadow(
        edgeColor ?? undefined,
        typeof shadeShadow === "string" ? shadeShadow : undefined,
        readTiered(r.edge.width),
      ),
      hasShade: r.shade !== "none",
    };
  },
  slider(c) {
    const sl = c.slider;
    const knob = resolveBoxSize(sl.knob.size);
    const pressed = resolveBoxSize(sl.knob.pressed, knob);
    const grad = readMode(sl.knob.gradient ?? null);
    const border = resolveColor(sl.knob.border);
    const shadow = resolveShadow(sl.knob.shadow);
    return {
      rail: readTiered(sl.rail),
      band: readTiered(sl.band),
      knobWidth: knob[0],
      knobHeight: knob[1],
      knobPressedWidth: pressed[0],
      knobPressedHeight: pressed[1],
      knobPressedOpacity: sl.knob.pressedOpacity ?? 1,
      knobStyle: {
        backgroundColor: resolveColor(sl.knob.background) ?? colors.card,
        ...(grad ? { backgroundImage: resolveTokenAliases(grad) } : {}),
        borderColor: border ?? "transparent",
        ...(shadow !== undefined ? { boxShadow: shadow } : {}),
      } satisfies ViewStyle,
      hasKnobEdge: border !== null && border !== "transparent",
      knobEdgeColor: border,
      knobShadow: shadow,
    };
  },
  progress(c) {
    return { height: c.progress.height };
  },
  spinner(c) {
    return { trackOpacity: c.spinner.trackOpacity };
  },
  popup(c) {
    return { corner: resolveCorner(c.popup.corner) };
  },
  list(c) {
    const bgCls = paintClass(c.list.item.highlight, "bg", "focus");
    const edge = c.list.item.edge;
    const edgeCls = edge === "none" ? null : paintClass(edge, "border", "focus");
    const hover = resolveColor(c.list.item.hover) ?? colors.selection;
    return {
      highlightClass: (withEdge = true) => (withEdge && edgeCls ? `${edgeCls} ` : "") + bgCls,
      hoverClass: paintClass(c.list.item.hover, "bg", "hover"),
      hover,
    };
  },
  tabs(c) {
    const tr = c.tabs.track;
    return {
      face: faceColor(tr.face),
      edge: tr.edge === "none" ? null : resolveColor(tr.edge),
      corner: resolveCorner(tr.corner),
      selectedWeight:
        c.tabs.selectedWeight === undefined ? null : readTiered(c.tabs.selectedWeight),
    };
  },
  well(c) {
    return { edge: c.well.edge === "none" ? null : resolveColor(c.well.edge) };
  },
};

export interface ResolvedControlMap {
  button: {
    readonly corner: (size: "sm" | "default" | "lg") => number;
    readonly shadow: ViewStyle["boxShadow"];
    readonly selected: { readonly style: ViewStyle; readonly ink: string };
    readonly secondary: { readonly style: ViewStyle };
    /** The outline button's own face (`null` bare) and its whole edge, bevel included. */
    readonly outline: { readonly face: string | null; readonly edge: ViewStyle };
    /** The outline edge's side color, for a rule or a frame drawn beside outline buttons. */
    readonly outlineEdge: string;
    readonly destructive: {
      readonly edge: string | null;
      readonly style: ViewStyle;
      readonly ink: string;
    };
  };
  badge: {
    readonly corner: number;
    /** A badge inside a field: its corner, and its ground and edge (`null` none). */
    readonly field: {
      readonly corner: number;
      readonly ground: string | null;
      readonly edge: string | null;
    };
  };
  field: {
    readonly trigger: "field" | "button";
    readonly edges: "all" | "bottom";
    readonly width: number;
    readonly radius: number;
    readonly bottomRadius: number;
    readonly sideColor: string | null;
    readonly sideClass: string;
    readonly bottomColor: string;
    readonly bottomClass: string;
    readonly ground: string;
    /** The ground under the pointer and with the keys; `null` keeps `ground`. */
    readonly hoverGround: string | null;
    readonly focusGround: string | null;
    /** The inner shadow of the surface `field.shade` names (`"none"` without one). */
    readonly shadow: ViewStyle["boxShadow"];
    readonly focusLine: boolean;
    readonly focusWidth: number;
    readonly focusUsesRing: boolean;
  };
  choice: {
    readonly size: number;
    readonly box: number;
    readonly corner: number;
    /** A grid cell's corner (a calendar's day); `"full"` resolves past half any cell. */
    readonly cell: number;
    readonly face: string | null;
    /** The inner shadow of the surface `choice.shade` names (`"none"` without one). */
    readonly shadow: ViewStyle["boxShadow"];
    readonly edge: ResolvedChoiceEdge;
    readonly checkedStyle: ViewStyle | null;
    readonly radioCheckedStyle: ViewStyle | null;
  };
  indicator: {
    /** The ring between a host's container and the dot at rest. */
    readonly inset: number;
    /** The ring under the pointer. Equals `inset` when the theme sets no hover ring. */
    readonly hover: number;
    /** The ring while pressed. Equals `inset` when the theme sets no pressed ring. */
    readonly pressed: number;
    /**
     * The dot a host of this container draws: the container less twice each ring, in each state.
     * A radio and a progress step pass `choice.size`; a slider passes its knob's size.
     */
    readonly dot: (container: number) => {
      readonly size: number;
      readonly hover: number;
      readonly pressed: number;
    };
    /** The stroke inside the dot (`null` draws none). */
    readonly edge: { readonly width: number; readonly color: string } | null;
    /** The slider thumb's inner dot (`null` leaves the thumb one disc). */
    readonly color: string | null;
  };
  switch: {
    readonly width: number;
    readonly height: number;
    readonly smallWidth: number;
    readonly smallHeight: number;
    readonly trackOffFace: string;
    readonly edge: ResolvedSwitchEdge;
    readonly knobWidth: number;
    readonly knobHeight: number;
    readonly knobSmallWidth: number;
    readonly knobSmallHeight: number;
    readonly knobOnWidth: number;
    readonly knobOnHeight: number;
    readonly knobPressedWidth: number;
    readonly knobPressedHeight: number;
    /** The knob under the pointer; equals the resting knob when the theme sets none. */
    readonly knobHoverWidth: number;
    readonly knobHoverHeight: number;
    /** The knob's opacity while held (1: it stays opaque). */
    readonly knobPressedOpacity: number;
    readonly knobStyle: (checked: boolean) => ViewStyle;
  };
  rail: {
    /** The groove's unfilled fill. */
    readonly face: string;
    /** The groove's edge and shaded inner shadow; `undefined` when it has neither. */
    readonly shadow: string | undefined;
    /** Whether the groove rests in a surface (`rail.shade` is not `"none"`). */
    readonly hasShade: boolean;
  };
  slider: {
    /** The groove's thickness. */
    readonly rail: number;
    readonly band: number;
    readonly knobWidth: number;
    readonly knobHeight: number;
    readonly knobPressedWidth: number;
    readonly knobPressedHeight: number;
    /** The knob's opacity while dragged (1: it stays opaque). */
    readonly knobPressedOpacity: number;
    readonly knobStyle: ViewStyle;
    readonly hasKnobEdge: boolean;
    readonly knobEdgeColor: string | null;
    readonly knobShadow: string | undefined;
  };
  progress: {
    readonly height: number;
  };
  spinner: { readonly trackOpacity: number };
  popup: { readonly corner: number };
  list: {
    readonly highlightClass: (withEdge?: boolean) => string;
    /** Pointer-over wash (`list.item.hover`), defaulting to the accent token. */
    readonly hoverClass: string;
    /** The same wash as a color, for a row that paints it inline. */
    readonly hover: string;
  };
  tabs: {
    readonly face: string | null;
    readonly edge: string | null;
    readonly corner: number;
    /** The selected label's weight; `null`, the `label` weight. */
    readonly selectedWeight: number | null;
  };
  well: { readonly edge: string | null };
}
