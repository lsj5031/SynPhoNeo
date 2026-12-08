// The interface's icons: lucide's paths (in lib/ui/icons.tsx) plus the few this app
// needs that it does not carry, drawn on a canvas in a theme color — no icon font, no
// glyph characters. Each sits in `IconButton`, which keeps the press area at 32pt even
// though the mark is 16pt.

import { View, type ViewStyle } from "nsh";
import { Icon, type IconNode } from "@/lib/ui/icons";
import { colors } from "@/lib/ui/theme";
import { disabledLook, focusLook, hoverLook, pressLook, statefulBase } from "./feedback";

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

/** Where an icon takes its color: the media bars are drawn on a dark cover. */
export type IconTone = "foreground" | "muted" | "onMedia";

function tintOf(tone: IconTone): string {
  // Read on every draw, so a change of theme recolors it.
  if (tone === "muted") return colors.mutedForeground;
  if (tone === "onMedia") return colors.onMedia;
  return colors.foreground;
}

/** The icon's size everywhere in the interface. */
export const ICON = 16;

/** The smallest an icon button may be, so it is as easy to hit as a small button. */
const HIT = 32;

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
  onPress: () => void;
  style?: ViewStyle;
}) {
  // Read in the attributes, not kept in the body: a selected button keeps its accent
  // under the pointer and the press (the shade deepens it rather than replacing it),
  // an unselected one takes a wash, and on a dark cover both lighten with the media's
  // white. `nsh` re-reads what an attribute reads, and only that.
  const face = () => (props.active === true ? colors.accent : "transparent");
  const ink = () => (props.tone === "onMedia" ? colors.onMedia : colors.foreground);
  return (
    <View
      testID={props.testID}
      role="button"
      accessibilityLabel={props.label}
      accessibilityState={
        props.pressed === undefined && props.disabled !== true
          ? undefined
          : {
              ...(props.pressed === undefined ? {} : { pressed: props.pressed }),
              ...(props.disabled === true ? { disabled: true } : {}),
            }
      }
      onPress={props.disabled === true ? undefined : props.onPress}
      style={{
        width: HIT,
        height: HIT,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: 6,
        ...statefulBase(face()),
        ...props.style,
      }}
      hoverStyle={props.disabled === true ? undefined : hoverLook(face(), ink())}
      activeStyle={props.disabled === true ? undefined : pressLook(face(), ink())}
      focusVisibleStyle={focusLook(props.tone === "onMedia" ? colors.onMedia : colors.ring)}
      disabledStyle={disabledLook()}
    >
      <Glyph icon={props.icon} tone={props.tone} fill={props.fill} />
    </View>
  );
}
