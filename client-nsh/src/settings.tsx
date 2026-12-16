// The advanced things that have an action, out of the daily path (specs/synphoneo-ui.md,
// rule 2): the thumbnail cache and the account. Nothing here is needed to look at
// photos, so none of it sits in the toolbar; no row is information without a control.

import { effect, keymap, Text, View } from "nsh";
import { Button, type ButtonVariant } from "@/components/ui/button";
import { colors, shape } from "@/lib/ui/theme";
import { IconButton, X } from "./icons";
import { floatingShadow } from "./feedback";
import { Pressable } from "./pressable";
import { type } from "./typography";

function Row(props: {
  testID: string;
  name: string;
  value: string;
  action: { label: string; testID: string; onPress: () => void; variant?: ButtonVariant };
}) {
  return (
    <View
      testID={props.testID}
      style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 8, borderBottomWidth: 1 }}
      class="border-border"
    >
      <Text class="text-foreground" style={type("body", { width: 88 })}>
        {props.name}
      </Text>
      <Text
        testID={`${props.testID}-value`}
        class="text-muted-foreground"
        style={type("body", { flex: 1, numberOfLines: 1, textOverflow: "ellipsis-middle" })}
      >
        {props.value}
      </Text>
      <Button testID={props.action.testID} variant={props.action.variant ?? "secondary"} onPress={props.action.onPress}>
        {props.action.label}
      </Button>
    </View>
  );
}

export function SettingsSheet(props: {
  onClose: () => void;
  /** The thumbnail cache's size, when this build has one. */
  cache?: { text: string; onClear: () => void };
  /** The signed-in account, shown on the account row beside the switch button. */
  account?: string;
  /** Signs out to the address form; there is no confirmation. */
  onSwitchAccount?: () => void;
}) {
  effect(() => keymap.bind({ escape: () => props.onClose() }));
  return (
    <View style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, alignItems: "center", justifyContent: "center", zIndex: 60 }}>
      <Pressable
        testID="settings-backdrop"
        label="关闭设置"
        base={colors.scrim}
        onPress={props.onClose}
        style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0 }}
      />
      <View
        testID="settings-sheet"
        class="bg-background border border-border"
        style={{ width: 360, borderRadius: shape.modal, padding: 20, gap: 6, ...floatingShadow() }}
      >
        <View style={{ flexDirection: "row", alignItems: "center" }}>
          <Text class="text-foreground" style={type("title")}>
            设置
          </Text>
          <View style={{ flex: 1 }} />
          <IconButton testID="settings-close" label="关闭" icon={X} tone="muted" onPress={props.onClose} />
        </View>

        {props.cache === undefined ? undefined : (
          <Row
            testID="setting-cache"
            name="缩略图缓存"
            value={props.cache.text}
            action={{ label: "清空", testID: "setting-cache-clear", onPress: props.cache.onClear, variant: "destructive" }}
          />
        )}
        {props.onSwitchAccount === undefined ? undefined : (
          <Row
            testID="setting-account"
            name="账号"
            value={props.account === undefined || props.account === "" ? "—" : props.account}
            action={{ label: "切换账号", testID: "setting-switch-account", onPress: props.onSwitchAccount }}
          />
        )}
      </View>
    </View>
  );
}
