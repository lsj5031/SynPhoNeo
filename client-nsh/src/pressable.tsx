// The app's one press target: every control a pointer can press — a button, an icon
// button, a chip, a folder row, a photo tile, a checkbox, a list row — is drawn by
// `Pressable`, so the six states are the same everywhere. The values are the spec's:
// a hover is the face mixed 93% with the text color, a press 86% with a 0.98 sink, both
// over 120 ms; the keyboard's ring is 2 pt inside the node; a disabled control fades to
// 0.65 and takes no pointer or press; a selected one is the selection fill, which a press
// still deepens, so "chosen" and "pressed" never look alike.
//
// Nothing here changes a layout property between states: only paint, opacity and the
// 0.98 transform, so a press cannot move a neighbour. The base is `nsh/base`'s Button,
// which brings the keyboard (Return and Space activate it), Tab order, the disabled
// semantics screen readers read, and `focusVisibleStyle` that only a keyboard focus
// gets — a mouse click shows no ring.

import type { AccessibilityState, JSX, StyleProp, ViewRef, ViewStyle } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { colors } from "@/lib/ui/theme";
import {
  disabledLook,
  focusLook,
  hoverLook,
  pressLook,
  statefulBase,
  TOUCH_SLOP,
} from "./feedback";

export interface PressableProps {
  testID?: string;
  /** The screen-reader name; required when the content is a mark, not text. */
  label?: string;
  role?: "button" | "checkbox" | "switch" | "tab" | "menuitem";
  /** No presses, no hover, no ring: faded and `disabled` for a reader. */
  disabled?: boolean;
  /** Work is running: no second press, but the label stays at full contrast. */
  busy?: boolean;
  /** Chosen (a toggled filter, the current density): the selection fill at rest. */
  selected?: boolean;
  /** Extra state a reader needs (`pressed` on a toggle, `checked` on the checkbox). */
  accessibilityState?: AccessibilityState;
  /** The resting fill; a selected target defaults to the selection tone. */
  base?: string;
  /** The ink the state mixes use; the media bars pass white. */
  ink?: string;
  style?: StyleProp<ViewStyle>;
  onPress?: () => void;
  /** The node, for a keyboard focus the app moves itself (`focus()`). */
  ref?: ViewRef | ((node: ViewRef) => void);
  children?: JSX.Element | JSX.Element[];
}

export function Pressable(props: PressableProps) {
  // Read in the attributes, so a change of selection or theme is followed: the face is
  // the selection tone when selected (unless the caller names another), transparent otherwise.
  const face = () => (props.selected === true ? (props.base ?? colors.selection) : (props.base ?? "transparent"));
  const ink = () => props.ink ?? colors.foreground;
  const off = () => props.disabled === true;
  return (
    <BaseButton
      ref={props.ref}
      testID={props.testID}
      accessibilityLabel={props.label}
      role={props.role ?? "button"}
      disabled={props.disabled === true || props.busy === true}
      selected={props.selected}
      accessibilityState={props.accessibilityState}
      hitSlop={TOUCH_SLOP}
      onPress={off() ? undefined : props.onPress}
      style={[{ ...statefulBase(face()) }, props.style ?? null]}
      hoverStyle={off() ? undefined : hoverLook(face(), ink())}
      activeStyle={off() ? undefined : pressLook(face(), ink())}
      focusVisibleStyle={focusLook(props.ink === colors.onMedia ? colors.onMedia : colors.ring)}
      disabledStyle={props.busy === true ? { cursor: "default" } : disabledLook()}
    >
      {props.children ?? <></>}
    </BaseButton>
  );
}
