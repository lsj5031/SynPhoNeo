// The keyboard's two surfaces: the command palette (rule 4) and the list of
// shortcuts the `?` help shows. A command is a name, a hint and a function — the
// library builds them, so every command runs the same code the pointer would.

import { effect, keymap, Scroll, signal, Text, View, windowSize } from "nsh";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { colors, shape } from "@/lib/ui/theme";
import { IconButton, X } from "./icons";
import { floatingShadow } from "./feedback";
import { KeyCap, KeyCombo } from "./keycap";
import { Pressable } from "./pressable";
import { type } from "./typography";

export interface Command {
  id: string;
  title: string;
  /** What it does, or where it goes: a right-aligned grey line. */
  hint?: string;
  /** Other spellings the search accepts (a month's `2026-12` beside its label). */
  keywords?: string;
  run: () => void;
}

export interface Shortcut {
  keys: string;
  what: string;
  group: "图库" | "灯箱" | "对话框";
}

/** Every shortcut the client binds, grouped by the context it works in. */
export const SHORTCUTS: readonly Shortcut[] = [
  { group: "图库", keys: "Ctrl+K", what: "命令面板" },
  { group: "图库", keys: "?", what: "快捷键" },
  { group: "图库", keys: "/", what: "搜索" },
  { group: "图库", keys: "M", what: "跳到月份" },
  { group: "图库", keys: "R", what: "刷新" },
  { group: "图库", keys: "方向键", what: "移动选中" },
  { group: "图库", keys: "Enter", what: "打开选中" },
  { group: "图库", keys: "Home / End", what: "第一格 / 最后一格" },
  { group: "图库", keys: "PageUp / PageDown", what: "上一屏 / 下一屏" },
  { group: "灯箱", keys: "← / →", what: "上一张 / 下一张" },
  { group: "灯箱", keys: "+ / −", what: "放大 / 缩小" },
  { group: "灯箱", keys: "0", what: "适应窗口" },
  { group: "灯箱", keys: "I", what: "拍摄信息" },
  { group: "对话框", keys: "Esc", what: "关闭当前对话框" },
  { group: "对话框", keys: "↑ / ↓", what: "选择项目" },
  { group: "对话框", keys: "Enter", what: "执行选中项" },
];

const SHORTCUT_GROUPS: readonly ("图库" | "灯箱" | "对话框")[] = ["图库", "灯箱", "对话框"];

/** Narrow a command list by what was typed; title, hint and keywords all count. */
export function matchCommands(commands: readonly Command[], query: string): Command[] {
  const needle = query.trim().toLowerCase();
  if (needle === "") return [...commands];
  return commands.filter(
    (command) =>
      command.title.toLowerCase().includes(needle) ||
      (command.hint ?? "").toLowerCase().includes(needle) ||
      (command.keywords ?? "").toLowerCase().includes(needle),
  );
}

/** The shortcuts, over the window: what `?` opens. */
export function ShortcutsHelp(props: { onClose: () => void }) {
  effect(() =>
    keymap.bind({
      escape: () => props.onClose(),
      "shift+/": () => props.onClose(),
    }),
  );
  return (
    <View
      style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, alignItems: "center", justifyContent: "center", zIndex: 60 }}
    >
      <Pressable testID="help-backdrop" label="关闭快捷键" base={colors.scrim} onPress={props.onClose} style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0 }} />
      <View
        testID="help-sheet"
        class="bg-background border border-border"
        style={{ width: 620, maxHeight: "82%", borderRadius: shape.modal, padding: 20, gap: 12, overflow: "hidden", ...floatingShadow() }}
      >
        <View style={{ flexDirection: "row", alignItems: "center" }}>
          <Text class="text-foreground" style={type("title")}>
            快捷键
          </Text>
          <View style={{ flex: 1 }} />
          <IconButton testID="help-close" label="关闭" icon={X} tone="muted" onPress={props.onClose} />
        </View>
        <Scroll style={{ maxHeight: 520 }}>
          <View style={{ gap: 12, paddingRight: 4, paddingBottom: 4 }}>
            {SHORTCUT_GROUPS.map((group) => (
              <View style={{ gap: 2 }}>
                <Text class="text-muted-foreground" style={type("muted", { fontWeight: 600 })}>
                  {group}
                </Text>
                {SHORTCUTS.filter((shortcut) => shortcut.group === group).map((shortcut) => (
                  <View
                    testID={`shortcut-${shortcut.keys}`}
                    style={{ flexDirection: "row", alignItems: "center", gap: 14 }}
                  >
                    <View style={{ width: 150, flexShrink: 0, flexDirection: "row", alignItems: "center", justifyContent: "flex-end" }}>
                      <KeyCombo keys={shortcut.keys} />
                    </View>
                    <Text class="text-muted-foreground" style={type("body", { flex: 1 })}>
                      {shortcut.what}
                    </Text>
                  </View>
                ))}
              </View>
            ))}
          </View>
        </Scroll>
      </View>
    </View>
  );
}

/**
 * The palette: a query, the commands that still match, and one highlighted row.
 * Up/Down move the highlight, Enter runs it, Esc closes — the mouse can press a row
 * too, but nothing here needs it.
 */
export function CommandPalette(props: { commands: readonly Command[]; onClose: () => void }) {
  const query = signal("");
  const picked = signal(0);
  const matches = signal<Command[]>([...props.commands]);
  const scrollTop = signal(0);

  effect(() => {
    const list = matchCommands(props.commands, query());
    matches.set(list);
    scrollTop.set(0);
    if (picked() >= list.length) picked.set(list.length === 0 ? 0 : list.length - 1);
  });

  function move(delta: number) {
    const length = matches().length;
    if (length === 0) return;
    picked.set((picked() + delta + length) % length);
  }

  function run(id?: string) {
    const command = id === undefined ? matches()[picked()] : matches().find((entry) => entry.id === id);
    if (command === undefined) return;
    props.onClose();
    command.run();
  }

  effect(() =>
    keymap.bind(
      {
        down: () => move(1),
        up: () => move(-1),
        enter: () => run(),
        escape: () => props.onClose(),
      },
      { when: "always", overFocused: true },
    ),
  );

  const rowHeight = 34;
  const rowPitch = rowHeight + 2;
  /** Room under the last row for the footer, so no row sits under it. */
  const FOOTER_HEIGHT = 28;
  const listHeight = () => {
    const count = matches().length;
    if (count === 0) return 0;
    const content = count * rowPitch - 2;
    const room = Math.max(180, windowSize().height - 230);
    // Whole rows only: the last one is never cut in half at the palette's edge.
    const rows = Math.max(1, Math.floor(room / rowPitch));
    return Math.min(content, rows * rowPitch);
  };
  const contentHeight = () => matches().length * rowPitch - 2 + FOOTER_HEIGHT;
  const listHasMore = () => contentHeight() > listHeight();
  const thumbHeight = () => {
    const view = listHeight();
    const content = contentHeight();
    return content <= view ? view : Math.max(24, Math.round((view * view) / content));
  };
  const thumbTop = () => {
    const view = listHeight();
    const room = contentHeight() - view;
    if (room <= 0) return 0;
    return Math.round((view - thumbHeight()) * Math.min(1, Math.max(0, scrollTop() / room)));
  };

  return (
    <View
      style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, alignItems: "center", zIndex: 60 }}
    >
      <Pressable testID="command-backdrop" label="关闭命令面板" base={colors.scrim} onPress={props.onClose} style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0 }} />
      <View
        testID="command-palette"
        class="bg-background border border-border"
        style={{ width: 560, marginTop: 90, borderRadius: shape.modal, padding: 10, gap: 8, ...floatingShadow() }}
      >
        <Input
          testID="command-input"
          value={query()}
          placeholder="搜索命令或月份"
          onChange={(event) => query.set(event.value)}
          plain
          style={{ width: "100%", height: 32, paddingHorizontal: 8, borderRadius: shape.control, backgroundColor: colors.muted, fontFamily: "sans-serif", fontSize: 13 }}
        />
        {matches().length === 0 ? (
          <View testID="command-empty" style={{ padding: 8, gap: 4 }}>
            <Text class="text-muted-foreground" style={type("body")}>
              没有匹配的命令
            </Text>
            <Text class="text-muted-foreground" style={type("muted")}>
              试试输入月份如 2026-11，或「刷新」「设置」。
            </Text>
          </View>
        ) : (
          <View style={{ position: "relative" }}>
          <Scroll style={{ height: listHeight() }} scrollbar={false} onScroll={(event) => scrollTop.set(event.offset.y)}>
            <View style={{ gap: 2, paddingBottom: FOOTER_HEIGHT }}>
              {matches().map((command, index) => (
                <Pressable
                  testID={`command-${command.id}`}
                  label={command.title}
                  selected={index === picked()}
                  base={index === picked() ? colors.muted : undefined}
                  onPress={() => run(command.id)}
                  style={{ height: rowHeight, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 8, borderRadius: shape.control }}
                >
                  <View
                    style={{
                      width: 3,
                      alignSelf: "stretch",
                      borderRadius: shape.small,
                      backgroundColor: index === picked() ? colors.foreground : "transparent",
                    }}
                  />
                  <Text class="text-foreground" style={type("body", { flex: 1, fontWeight: index === picked() ? 600 : 400 })}>
                    {command.title}
                  </Text>
                  {command.hint === undefined ? undefined : (
                    <Text class="text-muted-foreground" style={type("muted")}>
                      {command.hint}
                    </Text>
                  )}
                </Pressable>
              ))}
            </View>
          </Scroll>
          {listHasMore() ? (
            <View
              style={{
                position: "absolute",
                right: 4,
                top: 4,
                bottom: 4,
                width: 4,
                borderRadius: shape.full,
                backgroundColor: colors.muted,
                pointerEvents: "none",
              }}
            >
              <View
                style={{
                  position: "absolute",
                  left: 0,
                  right: 0,
                  top: thumbTop(),
                  height: thumbHeight(),
                  borderRadius: shape.full,
                  backgroundColor: colors.mutedForeground,
                }}
              />
            </View>
          ) : undefined}
          </View>
        )}
        <View style={{ height: FOOTER_HEIGHT, flexDirection: "row", alignItems: "center", gap: 14, paddingHorizontal: 6, flexShrink: 0 }}>
          {/* With no row to choose, the move and run hints would be lies: only close stays. */}
          <If when={matches().length > 0}>
            <View testID="command-hint-select" style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <KeyCap>↑↓</KeyCap>
              <Text class="text-muted-foreground" style={type("muted")}>
                选择
              </Text>
            </View>
            <View testID="command-hint-enter" style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <KeyCap>Enter</KeyCap>
              <Text class="text-muted-foreground" style={type("muted")}>
                执行
              </Text>
            </View>
          </If>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <KeyCap>Esc</KeyCap>
            <Text class="text-muted-foreground" style={type("muted")}>
              关闭
            </Text>
          </View>
        </View>
      </View>
    </View>
  );
}
