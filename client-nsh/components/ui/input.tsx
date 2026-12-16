// The app's one text field: `nsh/base`'s Input with the theme's field look, so every
// address, account, password, search and month box is the same visible box. A field
// at rest has the edge colour (3:1 on the page), the card fill, and the app's one thin
// focus ring when it takes the keyboard. On focus the field border turns transparent,
// so only the 2 pt ring shows and the field never reads as two boxes. `plain` is for a
// field that sits inside a framed control of its own (the search field, whose frame
// draws the ring); `noRing` is for one whose ring is drawn outside it (the month box).
// Both suppress the native browser outline so no field draws a second, heavier ring.
//
// `split` keeps the rest of the props reactive: the value, placeholder and handlers
// pass through as live bindings, so a controlled field follows its signal.

import { signal, split, type JSX, type ViewStyle } from "nsh";
import { Input as BaseInput, type InputProps } from "nsh/base";
import { colors, shape } from "@/lib/ui/theme";
import { focusLook } from "../../src/feedback";

export interface AppInputProps extends InputProps {
  /** No frame of its own: transparent, no edge, no ring (inside a framed field). */
  plain?: boolean;
  /** Draw the frame and edge but not the inner focus ring (an outer ring is shown). */
  noRing?: boolean;
  /** The field that failed validation: its edge carries the danger tint. */
  invalid?: boolean;
}

const NO_OUTLINE: ViewStyle = { outlineStyle: "none", outlineWidth: 0, outlineOffset: 0 };

export function Input(props: AppInputProps): JSX.Element {
  const focused = signal(false);
  const [, rest] = split(props, ["plain", "noRing", "invalid", "style", "onFocus", "onBlur"]);
  const look = () =>
    props.plain === true
      ? {
          height: 22,
          paddingHorizontal: 0,
          borderWidth: 0,
          backgroundColor: "transparent",
          ...NO_OUTLINE,
        }
      : {
          height: 28,
          paddingHorizontal: 8,
          borderRadius: shape.control,
          borderWidth: 1,
          borderColor: focused() ? "transparent" : props.invalid === true ? colors.destructive : colors.edge,
          backgroundColor: colors.card,
          color: colors.foreground,
          placeholderColor: colors.mutedForeground,
          // The state ring below is the only focus mark: no native outline on top.
          ...NO_OUTLINE,
        };
  const ring = props.plain === true || props.noRing === true ? NO_OUTLINE : focusLook(colors.ring);
  return (
    <BaseInput
      {...rest}
      onFocus={() => {
        focused.set(true);
        props.onFocus?.();
      }}
      onBlur={() => {
        focused.set(false);
        props.onBlur?.();
      }}
      focusStyle={ring}
      focusVisibleStyle={ring}
      style={[look(), props.style ?? null]}
    />
  );
}
