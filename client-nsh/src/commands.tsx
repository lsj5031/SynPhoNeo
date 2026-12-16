// The keyboard's two surfaces: the command palette (rule 4) and the list of
// shortcuts the `?` help shows. A command is a name, a hint and a function — the
// library builds them, so every command runs the same code the pointer would.

import { effect, keymap, Scroll, signal, Text, View, windowSize } from "nsh";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { colors, shape } from "@/lib/ui/theme";
import { IconButton, X } from "./icons";
import { floatingShadow } from "./feedback";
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
}

/** Every shortcut the client binds. The help sheet and the spec both read it. */
export const SHORTCUTS: readonly Shortcut[] = [
  { keys: "Ctrl+K", what: "命令面板" },
  { keys: "?", what: "快捷键" },
  { keys: "/", what: "搜索" },
  { keys: "M", what: "跳到月份" },
  { keys: "R", what: "刷新" },
  { keys: "← → ↑ ↓", what: "移动选中" },
  { keys: "Enter", what: "打开选中" },
  { keys: "Home / End", what: "第一张 / 最后一格" },
  { keys: "PageUp / PageDown", what: "上翻 / 下翻一屏" },
  { keys: "← →", what: "灯箱里上一张 / 下一张" },
  { keys: "+ / −", what: "放大 / 缩小" },
  { keys: "0", what: "复位到 1:1" },
  { keys: "I", what: "拍摄信息" },
  { keys: "Esc", what: "退一层" },
];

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

/** One keystroke line, in a monospace face so the keys line up. */
function Key(props: { children: string }) {
  return (
    <Text
      class="text-foreground"
      style={{
        fontFamily: "monospace",
        fontSize: 12,
        paddingHorizontal: 6,
        paddingVertical: 2,
        borderRadius: shape.small,
        backgroundColor: colors.muted,
        minWidth: 76,
        textAlign: "center",
      }}
    >
      {props.children}
    </Text>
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
        <View style={{ gap: 6 }}>
          {SHORTCUTS.map((shortcut) => (
            <View
              testID={`shortcut-${shortcut.keys}`}
              style={{ flexDirection: "row", alignItems: "center", gap: 12 }}
            >
              <Key>{shortcut.keys}</Key>
              <Text class="text-muted-foreground" style={type("body", { flex: 1 })}>
                {shortcut.what}
              </Text>
            </View>
          ))}
        </View>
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
  const listHeight = () => {
    const count = matches().length;
    if (count === 0) return 0;
    const content = count * rowPitch - 2;
    const room = Math.max(180, windowSize().height - 230);
    // Whole rows only: the last one is never cut in half at the palette's edge.
    const rows = Math.max(1, Math.floor(room / rowPitch));
    return Math.min(content, rows * rowPitch);
  };
  const contentHeight = () => matches().length * rowPitch - 2;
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
          <Scroll style={{ height: listHeight() }} onScroll={(event) => scrollTop.set(event.offset.y)}>
            <View style={{ gap: 2 }}>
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
                right: 2,
                top: 2,
                bottom: 2,
                width: 3,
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
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 6 }}>
          <Text class="text-muted-foreground" style={type("muted")}>
            ↑↓ 选择
          </Text>
          <Text class="text-muted-foreground" style={type("muted")}>
            Enter 执行
          </Text>
          <Text class="text-muted-foreground" style={type("muted")}>
            Esc 关闭
          </Text>
        </View>
      </View>
    </View>
  );
}
