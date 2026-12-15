// The app's one text field: `nsh/base`'s Input with the theme's field look, so every
// address, account, password, search and month box is the same visible box. A field
// at rest has the edge colour (3:1 on the page), the card fill, and a ring in the
// theme's focus colour when it takes the keyboard. `plain` is for a field that sits
// inside a framed control of its own (the search field, whose frame draws the ring);
// `noRing` is for one whose ring is drawn outside it (the month box).
//
// `split` keeps the rest of the props reactive: the value, placeholder and handlers
// pass through as live bindings, so a controlled field follows its signal.

import { signal, split, type JSX } from "nsh";
import { Input as BaseInput, type InputProps } from "nsh/base";
import { colors, shape } from "@/lib/ui/theme";
import { focusLook } from "../../src/feedback";

export interface AppInputProps extends InputProps {
  /** No frame of its own: transparent, no edge, no ring (inside a framed field). */
  plain?: boolean;
  /** Draw the frame and edge but not the inner focus ring (an outer ring is shown). */
  noRing?: boolean;
}

export function Input(props: AppInputProps): JSX.Element {
  const focused = signal(false);
  const [, rest] = split(props, ["plain", "noRing", "style", "onFocus", "onBlur"]);
  const look = () =>
    props.plain === true
      ? {
          height: 22,
          paddingHorizontal: 0,
          borderWidth: 0,
          backgroundColor: "transparent",
        }
      : {
          height: 28,
          paddingHorizontal: 8,
          borderRadius: shape.control,
          borderWidth: 1,
          borderColor: focused() ? colors.ring : colors.edge,
          backgroundColor: colors.card,
          color: colors.foreground,
          placeholderColor: colors.mutedForeground,
        };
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
      style={[
        look(),
        props.plain !== true && props.noRing !== true && focused() ? focusLook(colors.ring) : null,
        props.style ?? null,
      ]}
    />
  );
}
