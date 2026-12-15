// The advanced things, out of the daily path (specs/synphoneo-ui.md, rule 2): cache
// size and clearing, how much one page holds, where this machine keeps its files.
// Nothing here is needed to look at photos, so none of it sits in the toolbar.

import { effect, keymap, Text, View } from "nsh";
import { Button } from "@/components/ui/button";
import { colors, shape } from "@/lib/ui/theme";
import { floatingShadow } from "./feedback";
import { Pressable } from "./pressable";
import { type } from "./typography";

function Row(props: {
  testID: string;
  name: string;
  value: string;
  /** Let a long path wrap onto a second line instead of cutting its middle. */
  wrap?: boolean;
  action?: { label: string; testID: string; onPress: () => void };
}) {
  return (
    <View
      testID={props.testID}
      style={{ flexDirection: "row", alignItems: props.wrap === true ? "flex-start" : "center", gap: 12, paddingVertical: 8, borderBottomWidth: 1 }}
      class="border-border"
    >
      <Text class="text-foreground" style={type("body", { width: 110 })}>
        {props.name}
      </Text>
      <Text
        testID={`${props.testID}-value`}
        class="text-muted-foreground"
        style={type("body", { flex: 1, numberOfLines: props.wrap === true ? 2 : 1, textOverflow: "ellipsis-middle" })}
      >
        {props.value}
      </Text>
      {props.action === undefined ? undefined : (
        <Button testID={props.action.testID} size="sm" variant="secondary" onPress={props.action.onPress}>
          {props.action.label}
        </Button>
      )}
    </View>
  );
}

export function SettingsSheet(props: {
  onClose: () => void;
  /** The thumbnail cache's size, when this build has one. */
  cache?: { text: string; onClear: () => void };
  /** How many photos one request brings. */
  pageSize: number;
  /** Where this machine keeps view.json, the caches and the session. */
  dataDir: string;
  /** The heartbeat log the connection banner reads. */
  logPath: string;
  /** The signed-in account, shown on the account row beside the switch button. */
  account?: string;
  /** Signs out to the address form; there is no confirmation, only the library's undo. */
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
        style={{ width: 620, borderRadius: shape.container, padding: 18, gap: 6, ...floatingShadow() }}
      >
        <View style={{ flexDirection: "row", alignItems: "center" }}>
          <Text class="text-foreground" style={type("title")}>
            设置
          </Text>
          <View style={{ flex: 1 }} />
          <Button testID="settings-close" size="sm" variant="secondary" onPress={props.onClose}>
            关闭
          </Button>
        </View>

        {props.cache === undefined ? undefined : (
          <Row
            testID="setting-cache"
            name="缩略图缓存"
            value={props.cache.text}
            action={{ label: "清空", testID: "setting-cache-clear", onPress: props.cache.onClear }}
          />
        )}
        <Row testID="setting-page" name="每页张数" value={`${props.pageSize} 张`} />
        <Row testID="setting-data" name="数据目录" value={props.dataDir === "" ? "—" : props.dataDir} wrap />
        <Row testID="setting-log" name="心跳日志" value={props.logPath === "" ? "—" : props.logPath} wrap />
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
