// The three text levels the app draws with, and the fonts it draws them in.
//
// NSH's `fontFamily` is a per-Text style, not something a parent passes down, and a
// theme's `font-sans` is only a default: every Text names its own. So the sizes and
// the CJK fallback chain live here, once, instead of a `fontSize` per view.

import type { TextStyle } from "nsh";

/** Sans text: Windows gets 雅黑, macOS 苹方, then whatever the platform calls sans. */
export const FONT_SANS = '"Segoe UI", "Microsoft YaHei", "PingFang SC", sans-serif';

/** Numbers and code: a fixed pitch, with a CJK face after it for the units beside them. */
export const FONT_MONO = 'Consolas, ui-monospace, "Microsoft YaHei", monospace';

/**
 * A text level: `title` heads a view, `body` is the text itself, `muted` is the
 * count, hint or label beside it, and `num` is a size or a time in figures.
 */
export type TypeRole = "title" | "body" | "muted" | "num";

const SIZE: Record<TypeRole, number> = { title: 17, body: 13, muted: 11, num: 13 };
const WEIGHT: Record<TypeRole, number> = { title: 600, body: 400, muted: 410, num: 400 };

/**
 * The style for `role`, with `extra` laid over it (a margin, a weight of its own).
 * The line height is 1.45 of the size, which leaves CJK glyphs their top and bottom:
 * at 1.2, 雅黑's ascenders and descenders are clipped by the line box.
 */
export function type(role: TypeRole, extra: TextStyle = {}): TextStyle {
  const size = SIZE[role];
  return {
    fontFamily: role === "num" ? FONT_MONO : FONT_SANS,
    fontSize: size,
    fontWeight: WEIGHT[role],
    lineHeight: Math.round(size * 1.45),
    ...extra,
  };
}
