// A button: a label in one of the theme's fills, drawn on the app's one press target
// (`src/pressable.tsx`), so its rest, hover, press, keyboard ring and disabled states
// are the same as every other control's. This file is only the look: the fills, the
// sizes and the label's ink.

import type { JSX, StyleProp, ViewRef, ViewStyle } from "nsh";
import { alpha, colors, shape } from "@/lib/ui/theme";
import { AsText } from "@/lib/ui/utils";
import { Spinner } from "./spinner";
import { Pressable } from "../../src/pressable";
import { type } from "../../src/typography";

/** `default`: the citrus fill, the one main action of a decision area. `secondary`: a
 * raised neutral. `outline`: bare with a `border` edge. `ghost`: bare. `destructive`:
 * the danger tone's ink. */
export type ButtonVariant = "default" | "secondary" | "outline" | "ghost" | "destructive";

/** A button's size: 24 / 28 / 34 points tall with a pointer. */
export type ButtonSize = "sm" | "default" | "lg";

export interface ButtonProps {
  testID?: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Journal: shown as chosen (the current filter, the open panel). */
  selected?: boolean;
  disabled?: boolean;
  /** Work it started is running: no presses and the disabled look; the label says what. */
  busy?: boolean;
  /** What screen readers say, when the label alone is not enough. */
  accessibilityLabel?: string;
  /** Ink for a button on the media bars, where the theme's dark ink would vanish. */
  foreground?: string;
  role?: "button" | "checkbox" | "switch" | "tab" | "menuitem";
  style?: StyleProp<ViewStyle>;
  /** Runs on a press; a busy or disabled button takes none. */
  onPress?: () => void;
  /** The node, for a keyboard focus the app moves itself (`focus()`). */
  ref?: ViewRef | ((node: ViewRef) => void);
  /** A label, an element of its own, or both (a label and a `×`). */
  children?: string | JSX.Element | (string | JSX.Element)[];
}

/** The three heights, side padding and label sizes, read where they are used. */
const SIZES: Record<ButtonSize, { height: number; pad: number; font: number }> = {
  sm: { height: 24, pad: 8, font: 12 },
  default: { height: 28, pad: 12, font: 13 },
  lg: { height: 34, pad: 16, font: 14 },
};

function fillOf(variant: ButtonVariant): string {
  if (variant === "default") return colors.primary;
  if (variant === "secondary") return colors.card;
  return "transparent";
}

function inkOf(variant: ButtonVariant): string {
  if (variant === "default") return colors.primaryForeground;
  if (variant === "destructive") return colors.destructive;
  return colors.foreground;
}

/** The edge a variant draws: a neutral line for `secondary`, `outline` and
 * `destructive`; none for the filled and the bare ones. The width never changes. */
function edgeOf(variant: ButtonVariant): number {
  return variant === "secondary" || variant === "outline" || variant === "destructive" ? 1 : 0;
}

/** A button of a `variant` and a `size`, with the app's six states. */
export function Button(props: ButtonProps) {
  const variant = props.variant ?? "default";
  const dims = SIZES[props.size ?? "default"];
  const ink = props.foreground ?? inkOf(variant);
  const edge = edgeOf(variant);
  const selectedFace = props.selected === true && variant === "secondary";
  const base = selectedFace ? alpha(colors.primary, 0.12) : fillOf(variant);
  return (
    <Pressable
      ref={props.ref}
      testID={props.testID}
      label={props.accessibilityLabel}
      role={props.role}
      disabled={props.disabled === true}
      busy={props.busy === true}
      selected={props.selected}
      base={base}
      ink={ink}
      style={{
        minHeight: dims.height,
        paddingHorizontal: dims.pad,
        borderRadius: shape.control,
        borderWidth: edge,
        borderStyle: "solid",
        // The outline button's edge is the one a person needs to see: 3:1 on its
        // neighbour, where the decorative hairline is not.
        borderColor: edge > 0 ? (selectedFace ? alpha(colors.primary, 0.45) : variant === "outline" ? colors.edge : colors.border) : "transparent",
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 6,
        ...((props.style as ViewStyle | undefined) ?? {}),
      }}
      onPress={props.onPress}
    >
      {props.busy === true ? <Spinner size="sm" tint={ink} /> : undefined}
      <AsText style={type("body", { color: selectedFace ? colors.primary : ink, fontSize: dims.font })}>
        {props.children as JSX.Element}
      </AsText>
    </Pressable>
  );
}
