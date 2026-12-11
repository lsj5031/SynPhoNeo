/**
 * Palette tokens, tints, tone colors, the chart ramp and `ColorExpr` resolution.
 *
 * Derived from NSH examples/nsh-gallery-ui (Apache-2.0, © Longbridge); modified. See NOTICE.
 */
import type { Tokens } from "nsh";
import { token } from "nsh";

import type { ColorExpr, Mode, ModeOrFlat, ToneColorKey } from "../schema";
import { activeSpec, cache, isDark, readMode } from "./state";

/** Reactive token proxy object backed by NSH `token()`. */
function tokenGetters<K extends string>(names: Record<K, keyof Tokens>): Record<K, string> {
  const out = {} as Record<K, string>;
  for (const key of Object.keys(names) as K[]) {
    Object.defineProperty(out, key, {
      enumerable: true,
      get: () => readToken(names[key]) as string,
    });
  }
  return out;
}

export interface Palette {
  background: string;
  card: string;
  popover: string;
  muted: string;
  surface: string;
  foreground: string;
  mutedForeground: string;
  faint: string;
  primary: string;
  primaryForeground: string;
  secondary: string;
  /** A chosen row or chip's fill. */
  selection: string;
  /** An edge that carries meaning: a field, an outline button (3:1 on its neighbour). */
  edge: string;
  brand: string;
  border: string;
  line: string;
  input: string;
  ring: string;
  info: string;
  success: string;
  warning: string;
  destructive: string;
  scrim: string;
  media: string;
  onMedia: string;
}

/** Palette role. NSH's default `Tokens` omits several of these until a `theme.json` adds them. */
type ColorRole = keyof Palette;

/**
 * Palette role → token name. The cast keeps `nsh check` clean in an app that has no `theme.json`
 * and only switches themes with `selectTheme`.
 */
const COLOR_TOKENS = {
  background: "background",
  card: "card",
  popover: "popover",
  muted: "muted",
  surface: "surface",
  foreground: "foreground",
  mutedForeground: "muted-foreground",
  faint: "faint",
  primary: "primary",
  primaryForeground: "primary-foreground",
  secondary: "secondary",
  selection: "selection",
  edge: "edge",
  brand: "brand",
  border: "border",
  line: "line",
  input: "input",
  ring: "ring",
  info: "info",
  success: "success",
  warning: "warning",
  destructive: "destructive",
  scrim: "scrim",
  media: "media",
  onMedia: "on-media",
} as unknown as Record<ColorRole, keyof Tokens>;

/** Palette colors read reactively from active `theme.json` tokens. */
export const colors: Palette = tokenGetters(COLOR_TOKENS);

/**
 * Read one token by name, once per theme. Same reason as `COLOR_TOKENS`: a consumer without
 * `theme.json` does not list `radius-*` or `font-*` on `Tokens`.
 */
export function readToken(name: string): unknown {
  const m = cache();
  if (!m.tokens.has(name)) m.tokens.set(name, token(name as keyof Tokens));
  return m.tokens.get(name);
}

/** Mix `color` with transparency (`0`–`1`) using CSS `color-mix`. */
export function alpha(color: string, a: number): string {
  return `color-mix(in srgb, ${color} ${Math.min(Math.max(a, 0), 1) * 100}%, transparent)`;
}

const relativeAlpha = /oklch\(from \{([a-z0-9-]+)\} l c h \/ ([\d.]+)\)/g;

export function resolveTokenAliases(value: string): string {
  const m = cache();
  const cached = m.aliases.get(value);
  if (cached !== undefined) return cached;
  const out = aliases(value);
  m.aliases.set(value, out);
  return out;
}

function aliases(value: string): string {
  return value
    .replace(relativeAlpha, (whole, name: string, a: string) => {
      const c = readToken(name);
      return typeof c === "string" ? alpha(c, Number(a)) : whole;
    })
    .replace(/var\(--([a-z0-9-]+)\)/g, (whole, name: string) => {
      const c = readToken(name);
      return typeof c === "string" ? c : whole;
    })
    .replace(/\{([a-z0-9-]+)\}/g, (whole, name: string) => {
      const c = readToken(name);
      return typeof c === "string" ? c : whole;
    });
}

function resolveTintValue(role: "brand" | ToneColorKey, customAlpha?: number): string {
  const m = cache();
  const key = `${role}:${customAlpha ?? ""}`;
  const cached = m.tints.get(key);
  if (cached !== undefined) return cached;
  const out = resolveTintValue0(role, customAlpha);
  m.tints.set(key, out);
  return out;
}

function resolveTintValue0(role: "brand" | ToneColorKey, customAlpha?: number): string {
  const spec = activeSpec();
  const mode: Mode = isDark() ? "dark" : "light";
  if (customAlpha === undefined) {
    const custom = spec.tokens.tints?.[mode]?.[role];
    if (custom) return resolveTokenAliases(custom);
  }
  const base = colors[role];
  return alpha(base, customAlpha ?? spec.tokens.tintAlpha[mode]);
}

/** Reactive translucent tints (`tints.brand`, `tints.info`, `tints.success`, `tints.warning`, `tints.destructive`). */
export const tints: Record<"brand" | ToneColorKey, string> = {
  get brand() {
    return resolveTintValue("brand");
  },
  get info() {
    return resolveTintValue("info");
  },
  get success() {
    return resolveTintValue("success");
  },
  get warning() {
    return resolveTintValue("warning");
  },
  get destructive() {
    return resolveTintValue("destructive");
  },
};

export type Tone = "neutral" | "accent" | ToneColorKey;

/** Semantic text/border color for a UI tone. */
export const toneColor = (tone: Tone): string =>
  tone === "neutral" ? colors.mutedForeground : tone === "accent" ? colors.brand : colors[tone];

/** Subtle background tint for a UI tone. */
export const toneTint = (tone: Tone): string =>
  tone === "neutral" ? colors.surface : tone === "accent" ? tints.brand : tints[tone];

const THEME_COLOR_TOKENS = new Set<string>([
  "background",
  "card",
  "popover",
  "muted",
  "surface",
  "foreground",
  "muted-foreground",
  "faint",
  "primary",
  "primary-foreground",
  "secondary",
  "selection",
  "edge",
  "brand",
  "border",
  "line",
  "input",
  "ring",
  "info",
  "success",
  "warning",
  "destructive",
  "scrim",
  "media",
  "on-media",
]);

/** Resolve any `ColorExpr` (or mode-wrapped color) to a CSS color string, or `null` for `"none"`. */
export function resolveColor(
  expr: ModeOrFlat<ColorExpr | "none" | null> | undefined,
): string | null {
  if (expr === undefined || expr === null) return null;
  const m = cache();
  const key = colorKey(expr);
  if (m.colors.has(key)) return m.colors.get(key)!;
  const out = resolveColor0(expr);
  m.colors.set(key, out);
  return out;
}

/** Structural memo key for a color expression; the active mode is part of the epoch. */
function colorKey(expr: ModeOrFlat<ColorExpr | "none" | null>): string {
  if (expr === null) return "null";
  if (typeof expr === "string") return `s:${expr}`;
  if ("light" in expr && "dark" in expr) return `m:${colorKey(expr.light)}|${colorKey(expr.dark)}`;
  if ("tint" in expr) return `t:${expr.tint}:${expr.alpha ?? ""}`;
  return `c:${expr.color}:${expr.alpha ?? ""}`;
}

function resolveColor0(expr: ModeOrFlat<ColorExpr | "none" | null> | undefined): string | null {
  if (expr === undefined || expr === null) return null;
  const unwrapped = readMode(expr);
  if (unwrapped === null || unwrapped === "none") return null;
  if (typeof unwrapped === "string") {
    if (THEME_COLOR_TOKENS.has(unwrapped)) return readToken(unwrapped) as string;
    return resolveTokenAliases(unwrapped);
  }
  if ("tint" in unwrapped) {
    return resolveTintValue(unwrapped.tint, unwrapped.alpha);
  }
  if ("color" in unwrapped) {
    const base = THEME_COLOR_TOKENS.has(unwrapped.color)
      ? (readToken(unwrapped.color) as string)
      : resolveTokenAliases(unwrapped.color);
    return unwrapped.alpha === undefined ? base : alpha(base, unwrapped.alpha);
  }
  return null;
}

/** Reactive 5-series chart colors (defaults to `[brand, info, success, warning, destructive]`). */
function chartAt(index: 0 | 1 | 2 | 3 | 4): string {
  const m = cache();
  const cached = m.charts.get(index);
  if (cached !== undefined) return cached;
  const value = chartAt0(index);
  m.charts.set(index, value);
  return value;
}

function chartAt0(index: 0 | 1 | 2 | 3 | 4): string {
  const mode: Mode = isDark() ? "dark" : "light";
  const custom = activeSpec().tokens.chart?.[mode];
  if (custom) return resolveColor(custom[index]) ?? colors.primary;
  return [colors.brand, colors.info, colors.success, colors.warning, colors.destructive][index]!;
}

export const chart = {
  get chart1() {
    return chartAt(0);
  },
  get chart2() {
    return chartAt(1);
  },
  get chart3() {
    return chartAt(2);
  },
  get chart4() {
    return chartAt(3);
  },
  get chart5() {
    return chartAt(4);
  },
};
