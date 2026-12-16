// One keycap style for every shortcut hint in the client: toolbars, the command
// palette footer and the shortcut sheet all draw the same cap and the same separator.

import { Text, View, type ViewStyle } from "nsh";
import { colors, shape } from "@/lib/ui/theme";
import { type } from "./typography";

/** One key, drawn as a small raised cap. */
export function KeyCap(props: { children: string; style?: ViewStyle }) {
  return (
    <View
      style={{
        minWidth: 22,
        height: 22,
        paddingHorizontal: 6,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: shape.small,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.muted,
        ...props.style,
      }}
    >
      <Text style={type("muted", { fontFamily: "Consolas, monospace", fontSize: 11, fontWeight: 600, color: colors.foreground })}>
        {props.children}
      </Text>
    </View>
  );
}

/**
 * One shortcut's keys. Alternates are split by `/` and drawn as separate caps with
 * the same thin slash between them, so no list of keys is ever one long glyph string.
 */
export function KeyCombo(props: { keys: string; style?: ViewStyle }) {
  const tokens = props.keys
    .split(" / ")
    .map((token) => token.trim())
    .filter((token) => token !== "");
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4, ...props.style }}>
      {tokens.map((token, index) => (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          {index > 0 ? (
            <Text class="text-muted-foreground" style={type("muted")}>
              /
            </Text>
          ) : undefined}
          <KeyCap>{token}</KeyCap>
        </View>
      ))}
    </View>
  );
}
