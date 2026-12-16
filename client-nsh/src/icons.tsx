// The interface's icons: lucide's paths (in lib/ui/icons.tsx) plus the few this app
// needs that it does not carry, drawn on a canvas in a theme color — no icon font, no
// glyph characters. Each sits in `IconButton`, which keeps the press area at 32pt even
// though the mark is 16pt.

import type { ViewStyle } from "nsh";
import { Text, View } from "nsh";
import { Tooltip } from "nsh/base";
import { Icon, type IconNode } from "@/lib/ui/icons";
import { colors, shape } from "@/lib/ui/theme";
import { floatingShadow, MIN_HIT } from "./feedback";
import { Pressable } from "./pressable";

export { Search, X, ChevronDown, ChevronLeft, ChevronRight } from "@/lib/ui/icons";

/** A solid triangle: playing. */
export const Play: IconNode = [["polygon", { points: "7 4 20 12 7 20" }]];

/** Two bars: paused. */
export const Pause: IconNode = [
  ["rect", { x: "6", y: "4", width: "4", height: "16", rx: "1" }],
  ["rect", { x: "14", y: "4", width: "4", height: "16", rx: "1" }],
];

/** A speaker with its waves: audible. */
export const VolumeOn: IconNode = [
  ["polygon", { points: "11 5 6 9 2 9 2 15 6 15 11 19" }],
  ["path", { d: "M15.5 8.5a5 5 0 0 1 0 7" }],
  ["path", { d: "M19 5a10 10 0 0 1 0 14" }],
];

/** A speaker crossed out: muted. */
export const VolumeOff: IconNode = [
  ["polygon", { points: "11 5 6 9 2 9 2 15 6 15 11 19" }],
  ["path", { d: "m22 9-6 6" }],
  ["path", { d: "m16 9 6 6" }],
];

/** A bin: clearing the thumbnail cache. */
export const ClearCacheIcon: IconNode = [
  ["path", { d: "M3 6h18" }],
  ["path", { d: "M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" }],
  ["path", { d: "M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" }],
  ["path", { d: "M10 11v6" }],
  ["path", { d: "M14 11v6" }],
];

/** A folder: the tree of folders the NAS keeps, one level at a time. */
export const FolderIcon: IconNode = [
  ["path", { d: "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" }],
];

/** A gear: the advanced settings, out of the daily path. */
export const SettingsIcon: IconNode = [
  ["circle", { cx: "12", cy: "12", r: "3" }],
  ["path", { d: "M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H10a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V10a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" }],
];

/** A question mark in a circle: the shortcut list. */
export const HelpIcon: IconNode = [
  ["circle", { cx: "12", cy: "12", r: "9" }],
  ["path", { d: "M9.5 9a2.5 2.5 0 1 1 3.6 2.3c-.7.4-1.1 1-1.1 1.8v.4" }],
  ["path", { d: "M12 17h.01" }],
];

/** A warning mark: the offline and expired-session bars. */
export const AlertIcon: IconNode = [
  ["path", { d: "M12 3 2.5 20h19z" }],
  ["path", { d: "M12 9v5" }],
  ["path", { d: "M12 17h.01" }],
];

/** An i in a circle: the photo's information, shown on request. */
export const InfoIcon: IconNode = [
  ["circle", { cx: "12", cy: "12", r: "9" }],
  ["path", { d: "M12 11v5" }],
  ["path", { d: "M12 8h.01" }],
];

/** Density, one glyph each: many small tiles, a few, one. */
export const DensitySmall: IconNode = [
  ["rect", { x: "3", y: "3", width: "18", height: "18", rx: "2" }],
  ["path", { d: "M3 9h18" }],
  ["path", { d: "M3 15h18" }],
  ["path", { d: "M9 3v18" }],
  ["path", { d: "M15 3v18" }],
];

export const DensityMedium: IconNode = [
  ["rect", { x: "3", y: "3", width: "18", height: "18", rx: "2" }],
  ["path", { d: "M12 3v18" }],
  ["path", { d: "M3 12h18" }],
];

export const DensityLarge: IconNode = [["rect", { x: "3", y: "3", width: "18", height: "18", rx: "2" }]];

/** The sort control: lines longest first, and the arrow that says which way. */
export const SortIcon: IconNode = [
  ["path", { d: "M4 6h10" }],
  ["path", { d: "M4 12h7" }],
  ["path", { d: "M4 18h4" }],
  ["path", { d: "M18 5v14" }],
  ["path", { d: "M15 16l3 3 3-3" }],
];

/** The toolbar's overflow: the actions that do not fit the row at this width. */
export const MoreIcon: IconNode = [
  ["circle", { cx: "5", cy: "12", r: "1" }],
  ["circle", { cx: "12", cy: "12", r: "1" }],
  ["circle", { cx: "19", cy: "12", r: "1" }],
];

/** Where an icon takes its color: the media bars are drawn on a dark cover. */
export type IconTone = "foreground" | "muted" | "onMedia" | "destructive";

function tintOf(tone: IconTone): string {
  if (tone === "destructive") return colors.destructive;
  // Read on every draw, so a change of theme recolors it.
  if (tone === "muted") return colors.mutedForeground;
  if (tone === "onMedia") return colors.onMedia;
  return colors.foreground;
}

/** The icon's size everywhere in the interface. */
export const ICON = 16;

/** The smallest an icon button may be, so it is as easy to hit as a small button. */
const HIT = MIN_HIT;

/** One icon, 16pt unless a caller needs another size, in `tone`. */
export function Glyph(props: { icon: IconNode; tone?: IconTone; size?: number; fill?: boolean }) {
  return <Icon icon={props.icon} size={props.size ?? ICON} tint={tintOf(props.tone ?? "foreground")} fill={props.fill} />;
}

/**
 * An icon button: the mark, inside a `HIT`-sized pressable that shows `active` with
 * the screen's accent color, lightens under the pointer, sinks one step deeper while
 * pressed, rings on the keyboard's focus and fades when disabled.
 */
export function IconButton(props: {
  testID?: string;
  /** Its name for a reader, and the only thing a test can press: an icon is not text. */
  label: string;
  icon: IconNode;
  tone?: IconTone;
  fill?: boolean;
  pressed?: boolean;
  active?: boolean;
  /** No hand, no press, and its mark faded: it cannot be used now. */
  disabled?: boolean;
  /**
   * The name under the pointer (and on the keyboard's focus), so an icon is never a
   * riddle: on by default, off where the caller already shows the words beside it.
   */
  tooltip?: boolean;
  onPress: () => void;
  style?: ViewStyle;
}) {
  // `active` is the chosen face (the same accent a selected chip takes), `pressed` is
  // what a reader hears for a toggle; the pointer states come from `Pressable`, which
  // deepens the accent on hover and the press instead of replacing it.
  const button = (
    <Pressable
      testID={props.testID}
      label={props.label}
      disabled={props.disabled === true}
      selected={props.active === true}
      ink={props.tone === "onMedia" ? colors.onMedia : colors.foreground}
      accessibilityState={
        props.pressed === undefined && props.disabled !== true
          ? undefined
          : {
              ...(props.pressed === undefined ? {} : { pressed: props.pressed }),
              ...(props.disabled === true ? { disabled: true } : {}),
            }
      }
      onPress={props.onPress}
      style={{
        width: HIT,
        height: HIT,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: shape.control,
        ...props.style,
      }}
    >
      <Glyph icon={props.icon} tone={props.tone} fill={props.fill} />
    </Pressable>
  );
  if (props.tooltip === false) return button;
  return (
    <View
      style={{ width: HIT, height: HIT }}
      tooltip={
        <Tooltip
          class="bg-foreground"
          style={{ paddingHorizontal: 8, paddingVertical: 4, borderRadius: shape.control, ...floatingShadow() }}
        >
          <Text style={{ color: colors.background, fontSize: 12 }}>{props.label}</Text>
        </Tooltip>
      }
    >
      {button}
    </View>
  );
}
