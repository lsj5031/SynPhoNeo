// One notice for every empty, loading and failed place in the client. The spec
// (specs/synphoneo-ui.md, rule 7) says an edge state is never a bare zero and never
// three different paragraphs in three files: it is this component, with a title that
// says what happened, a detail that says why, and one action that says what next.
//
// The toast is the same idea for something that already happened: a line at the
// bottom that can be taken back for five seconds (rule 6). There is no dialog here.

import { signal, Text, View, type ViewStyle } from "nsh";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { alpha, colors, shape } from "@/lib/ui/theme";
import { AlertIcon, Glyph } from "./icons";
import { type } from "./typography";

export type NoticeTone = "empty" | "error" | "loading";

/** One place's notice: what, why, and the one thing to do about it. */
export function Notice(props: {
  testID?: string;
  tone?: NoticeTone;
  title: string;
  detail?: string;
  action?: { label: string; testID: string; onPress: () => void };
  style?: ViewStyle;
}) {
  const tone = props.tone ?? "empty";
  return (
    <View
      testID={props.testID}
      style={{
        alignItems: "center",
        justifyContent: "center",
        gap: 10,
        padding: 24,
        ...props.style,
      }}
    >
      <Text
        class={tone === "error" ? "text-destructive" : "text-foreground"}
        style={type("title")}
      >
        {props.title}
      </Text>
      {props.detail === undefined ? undefined : (
        <Text
          class="text-muted-foreground"
          style={type("body", { textAlign: "center", maxWidth: 460 })}
        >
          {props.detail}
        </Text>
      )}
      {props.action === undefined ? undefined : (
        <Button testID={props.action.testID} variant="secondary" onPress={props.action.onPress}>
          {props.action.label}
        </Button>
      )}
    </View>
  );
}

/**
 * The one loading placeholder: its line of text in the middle of the box it fills,
 * on both axes. By default it is a layer over the nearest positioned parent, so a
 * row of content cannot push it to one side and nothing moves when the content
 * arrives; `inline` fills its parent in the normal flow, for a box with nothing
 * else in it yet. Every screen uses this one, so the centring cannot drift.
 */
export function Loading(props: {
  testID?: string;
  text: string;
  /** Fill its parent in the flow instead of laying over it. */
  inline?: boolean;
  /** The lightbox draws its text on the photo's dark scrim. */
  onMedia?: boolean;
  style?: ViewStyle;
}) {
  return (
    <View
      testID={props.testID}
      style={{
        alignItems: "center",
        justifyContent: "center",
        padding: 24,
        ...(props.inline === true
          ? { flex: 1, alignSelf: "stretch" }
          : { position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }),
        ...props.style,
      }}
    >
      {/* The line stays the exact centre of the pane; the ring sits above it
          without taking layout space, so the centre never drifts. */}
      <View style={{ position: "relative", alignItems: "center", justifyContent: "center" }}>
        <Spinner
          testID="loading-spinner"
          size="default"
          tint={props.onMedia === true ? colors.onMedia : colors.mutedForeground}
          style={{ position: "absolute", top: -32, left: "50%", marginLeft: -8 }}
        />
        <Text
          class={props.onMedia === true ? "text-on-media" : "text-muted-foreground"}
          style={type("body", { textAlign: "center" })}
        >
          {props.text}
        </Text>
      </View>
    </View>
  );
}

/**
 * One inline error row for every section: icon, one 13 pt line and, when there is
 * one, an action immediately after the words. It is the same fixed 36 pt strip in
 * the toolbar flow, under the facets panel and in the month box's check.
 */
export function InlineError(props: {
  testID?: string;
  textTestID?: string;
  text: string;
  action?: { label: string; testID: string; onPress: () => void; disabled?: boolean };
  /** A second, quieter way out (for example 切换账号 beside 重连 on the offline strip). */
  secondaryAction?: { label: string; testID: string; onPress: () => void; disabled?: boolean };
  style?: ViewStyle;
}) {
  return (
    <View
      testID={props.testID}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        height: 36,
        paddingHorizontal: 16,
        // White card beneath the destructive text keeps 4.5:1; the red border names the state.
        backgroundColor: colors.card,
        borderBottomWidth: 1,
        borderColor: alpha(colors.destructive, 0.25),
        ...props.style,
      }}
    >
      <Glyph icon={AlertIcon} tone="destructive" />
      <Text
        testID={props.textTestID}
        class="text-destructive"
        style={type("body", { fontSize: 13, fontWeight: 600, flexShrink: 1, numberOfLines: 1 })}
      >
        {props.text}
      </Text>
      {props.action === undefined ? undefined : (
        <Button
          testID={props.action.testID}
          size="sm"
          variant="outline"
          disabled={props.action.disabled === true}
          onPress={props.action.onPress}
        >
          {props.action.label}
        </Button>
      )}
      {props.secondaryAction === undefined ? undefined : (
        <Button
          testID={props.secondaryAction.testID}
          size="sm"
          variant="ghost"
          disabled={props.secondaryAction.disabled === true}
          onPress={props.secondaryAction.onPress}
        >
          {props.secondaryAction.label}
        </Button>
      )}
    </View>
  );
}

export interface Toast {
  id: number;
  text: string;
  /** The label of the button that takes it back; `撤销` unless the caller says otherwise. */
  undoLabel: string;
  undo?: () => void;
  /**
   * Runs when the toast goes away without the undo being taken — the five seconds
   * ran out, or it was dismissed. It is where a deferred commit happens.
   */
  onGone?: () => void;
}

/** The toasts on screen now; empty most of the time. */
export const toasts = signal<Toast[]>([]);

let nextToast = 1;
const timers = new Map<number, ReturnType<typeof setTimeout>>();

/** How long an undo stays offered. The spec's number: five seconds. */
export const TOAST_MS = 5000;

export function dismissToast(id: number, options?: { undone?: boolean }) {
  const timer = timers.get(id);
  if (timer !== undefined) clearTimeout(timer);
  timers.delete(id);
  const toast = toasts().find((entry) => entry.id === id);
  toasts.update((list) => list.filter((entry) => entry.id !== id));
  // Taken back, nothing is left to commit; gone on its own, the commit is due.
  if (options?.undone !== true) toast?.onGone?.();
}

/**
 * Says what just happened, at the bottom, with a way back for TOAST_MS. `undo` is
 * what the button does; a toast without one (nothing can be restored) says so with
 * its own label instead of pretending.
 */
export function showToast(
  text: string,
  options?: { undo?: () => void; undoLabel?: string; ms?: number; onGone?: () => void },
): number {
  const id = nextToast++;
  const toast: Toast = { id, text, undo: options?.undo, undoLabel: options?.undoLabel ?? "撤销", onGone: options?.onGone };
  toasts.update((list) => [...list, toast]);
  timers.set(
    id,
    setTimeout(() => dismissToast(id), options?.ms ?? TOAST_MS),
  );
  return id;
}

/** The toasts, bottom centre, over everything: the lightest possible confirmation. */
export function ToastHost() {
  return (
    <View
      testID="toast-host"
      style={{ position: "absolute", left: 0, right: 0, bottom: 24, alignItems: "center", gap: 8, zIndex: 70 }}
    >
      {toasts().map((toast) => (
        <View
          testID={`toast-${toast.id}`}
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 12,
            paddingLeft: 14,
            paddingRight: 6,
            paddingVertical: 6,
            borderRadius: shape.control,
            backgroundColor: colors.foreground,
          }}
        >
          <Text testID={`toast-text-${toast.id}`} style={type("body", { color: colors.background })}>
            {toast.text}
          </Text>
          {toast.undo === undefined ? undefined : (
            <Button
              testID="toast-undo"
              size="sm"
              variant="secondary"
              onPress={() => {
                const undo = toast.undo;
                dismissToast(toast.id, { undone: true });
                undo?.();
              }}
            >
              {toast.undoLabel}
            </Button>
          )}
        </View>
      ))}
    </View>
  );
}
