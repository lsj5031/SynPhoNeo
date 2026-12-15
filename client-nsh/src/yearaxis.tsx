// The year axis: the years down the side of a grid, each as tall as its share of the
// photos (PRD §5.3), a drag that previews the month under the pointer, and a press on
// a year that did not drag. The library and an album both draw this — one
// implementation, so the two cannot drift apart (specs/synphoneo-ui.md §9.3).
//
// At rest it is a short line marking the current year, not an empty column. The full
// axis opens while the grid scrolls, while the pointer is anywhere in the grid it
// stands beside, or while the keyboard focus is on it; it fades in over 130 ms, and
// appears at once when the system asks for less motion. Its 56 points are reserved
// whether it is open or folded: only what it draws changes, so no photo moves.

import { createMotion, effect, reduceMotion, signal, Text, View } from "nsh";
import { shape } from "@/lib/ui/theme";
import { focusLook, hoverLook, pressLook, statefulBase } from "./feedback";
import { axisFadeFrames } from "./motion";
import { clamp01, type YearSpan } from "./timeline";
import { type } from "./typography";

/** The column's width, kept open whether the axis is folded or not (points). */
const AXIS_WIDTH = 56;

export function YearAxis(props: {
  testID: string;
  /** What one year's segment is called: `axis-2026`, `album-axis-2026`. */
  yearTestID: (year: number) => string;
  spans: readonly YearSpan[];
  /** The year the grid is looking at: the one on screen, marked. */
  current: number;
  /** The month under the pointer while a drag runs; "" when there is none. */
  preview: string;
  /** The grid is moving: the full axis is shown while it does. */
  active: boolean;
  /** The pointer (or the keyboard focus) is somewhere in the grid area it stands beside. */
  revealed?: boolean;
  /** The pointer's place down the axis, 0…1: the parent turns it into a month. */
  onPreview: (ratio: number) => void;
  /** The pointer left the axis; `moved` is a drag, which goes to the month previewed. */
  onRelease: (moved: boolean) => void;
  /** A press on a year that did not drag. */
  onPick: (year: number) => void;
}) {
  /** Each segment's height, so a drag inside one maps to its own share of the axis. */
  const heights = new Map<number, number>();
  /** The bar's own height, so a year with few photos knows its share is too small to label. */
  const barHeight = signal(0);
  /** The pointer is on the axis itself: it is open for as long as it is. */
  const hovered = signal(false);
  /** The keyboard focus is in the axis: the column itself, or a year in it. */
  const focused = signal(false);
  const open = () => props.active || props.revealed === true || hovered() || focused();
  /** What the years fade in through. It sits at 1 whenever the axis is not arriving. */
  const reveal = createMotion({ initial: { opacity: 1 } });
  let wasOpen = false;
  // The axis opens on the frame the pointer or the focus arrives, from clear: a fade,
  // not a pop. Under reduced motion it is simply there, whole, in that frame.
  effect(() => {
    const shown = open();
    if (shown === wasOpen) return;
    wasOpen = shown;
    reveal.stop();
    if (!shown) return;
    if (reduceMotion()) {
      reveal.opacity.set(1);
      return;
    }
    void reveal.play(axisFadeFrames());
  });
  const currentSpan = props.spans.find((span) => span.year === props.current);
  let startY = 0;
  let wasDrag = false;

  return (
    // The column keeps its 56 points whether it is open or folded: a width that grew on
    // hover would resize the grid under the pointer and fetch its pictures again for the
    // new size. It takes the row's whole height too: a segment is a share of the bar, so
    // a bar of no height draws nothing.
    <View
      testID={props.testID}
      style={{
        width: AXIS_WIDTH,
        minWidth: AXIS_WIDTH,
        flexShrink: 0,
        alignSelf: "stretch",
        height: "100%",
        flexDirection: "column",
        borderLeftWidth: 1,
        paddingVertical: 4,
      }}
      class="border-border"
      // The column is a stop of the keyboard focus even while it is folded, so Tab
      // reaches it and opens it: a control nobody can reach is not discoverable.
      focusable
      focusVisibleStyle={focusLook()}
      accessibilityLabel={`年份轴：${props.current} 年`}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      onFocusIn={() => focused.set(true)}
      onFocusOut={() => focused.set(false)}
      onLayout={(event) => barHeight.set(event.bounds.size.height)}
    >
      {/* At rest: the current year's own short line, and nothing else. */}
      <If when={!open()}>
        <View style={{ flex: 1, width: "100%", position: "relative" }}>
          <View
            class="bg-border"
            style={{ position: "absolute", right: 6, top: 0, bottom: 0, width: 1 }}
          />
          <If when={currentSpan !== undefined}>
            <View
              testID={`${props.testID}-year-line`}
              class="bg-foreground"
              style={{
                position: "absolute",
                right: 5,
                top: `${(currentSpan?.start ?? 0) * 100}%`,
                height: `${Math.max(0.02, (currentSpan?.end ?? 0) - (currentSpan?.start ?? 0)) * 100}%`,
                width: 3,
                borderRadius: shape.small,
              }}
            />
          </If>
        </View>
      </If>

      {/* The years take the same column the line had: when they arrive, they arrive
          inside it, so nothing beside them moves. */}
      <If when={open()}>
        <View style={{ flex: 1, width: "100%", ...reveal.style }}>
          {props.spans.map((span, index) => {
            const current = span.year === props.current;
            return (
              <View
                testID={props.yearTestID(span.year)}
                role="button"
                accessibilityLabel={`${span.year} 年`}
                // The year on screen is marked, for the eye and for assistive technologies.
                accessibilityState={{ selected: current }}
                onLayout={(event) => heights.set(index, event.bounds.size.height)}
                onStartShouldSetResponder={() => true}
                onResponderGrant={(event) => {
                  startY = event.locationY;
                  props.onPreview(span.start);
                  event.stopPropagation();
                }}
                onResponderMove={(event) => {
                  const height = heights.get(index) ?? 0;
                  const within = height <= 0 ? 0 : clamp01(event.locationY / height);
                  props.onPreview(span.start + within * (span.end - span.start));
                }}
                onResponderRelease={(event) => {
                  const moved = Math.abs(event.locationY - startY) > 4;
                  wasDrag = moved;
                  props.onRelease(moved);
                }}
                onPress={() => {
                  // The press after a drag is that drag's own: it changes nothing.
                  if (wasDrag) {
                    wasDrag = false;
                    return;
                  }
                  props.onPick(span.year);
                }}
                style={{
                  flexGrow: Math.max(span.count, 1),
                  flexBasis: 0,
                  justifyContent: "center",
                  alignItems: "center",
                  ...statefulBase(),
                }}
                hoverStyle={hoverLook()}
                activeStyle={pressLook()}
                focusVisibleStyle={focusLook()}
              >
                {/* A year with a sliver of the bar has no room for its number: two labels
                    stacked on top of each other say less than one. The year in view keeps it. */}
                <If when={current || (span.end - span.start) * barHeight() >= 10}>
                  <Text
                    class={current ? "text-foreground" : "text-muted-foreground"}
                    style={type("muted", current ? { fontWeight: 600 } : undefined)}
                  >
                    {span.year}
                  </Text>
                </If>
              </View>
            );
          })}
        </View>
      </If>

      {/* The month the drag is on, just left of the axis. */}
      <If when={props.preview !== ""}>
        <View
          testID="axis-preview"
          class="bg-muted"
          style={{ position: "absolute", top: 4, right: 60, padding: 6, borderRadius: shape.control }}
        >
          <Text class="text-foreground" style={type("body")}>
            {props.preview}
          </Text>
        </View>
      </If>
    </View>
  );
}
