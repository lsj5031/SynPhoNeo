// The keyboard's two surfaces: the command palette (rule 4) and the list of
// shortcuts the `?` help shows. A command is a name, a hint and a function — the
// library builds them, so every command runs the same code the pointer would.

import { effect, keymap, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { Button } from "@/components/ui/button";
import { colors } from "@/lib/ui/theme";
import { Pressable } from "./pressable";
import { type } from "./typography";

export interface Command {
  id: string;
  title: string;
  /** What it does, or where it goes: a right-aligned grey line. */
  hint?: string;
  run: () => void;
}

export interface Shortcut {
  keys: string;
  what: string;
}

/** Every shortcut the client binds. The help sheet and the spec both read it. */
export const SHORTCUTS: readonly Shortcut[] = [
  { keys: "Ctrl+K", what: "命令面板：跳月份、切视图、切密度、开/清筛选、打开选中照片、重连 NAS" },
  { keys: "?", what: "这份快捷键清单" },
  { keys: "/", what: "聚焦搜索框" },
  { keys: "← → ↑ ↓", what: "在网格里移动选中的照片" },
  { keys: "Enter", what: "打开选中的照片" },
  { keys: "Home / End", what: "回到第一张 / 最后一格" },
  { keys: "PageUp / PageDown", what: "上翻 / 下翻一屏" },
  { keys: "← →", what: "灯箱里上一张 / 下一张" },
  { keys: "+ / −", what: "灯箱里放大 / 缩小" },
  { keys: "0", what: "灯箱里复位到 1:1" },
  { keys: "I", what: "灯箱里展开 / 收起拍摄信息" },
  { keys: "Esc", what: "逐层退出：命令面板 → 设置 → 帮助 → 面板 → 相册详情 → 灯箱" },
];

/** Narrow a command list by what was typed; the title and the hint both count. */
export function matchCommands(commands: readonly Command[], query: string): Command[] {
  const needle = query.trim().toLowerCase();
  if (needle === "") return [...commands];
  return commands.filter(
    (command) =>
      command.title.toLowerCase().includes(needle) || (command.hint ?? "").toLowerCase().includes(needle),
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
        borderRadius: 4,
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
      <Pressable testID="help-backdrop" label="关闭快捷键" onPress={props.onClose} style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0 }} />
      <View
        testID="help-sheet"
        class="bg-background border border-border"
        style={{ width: 620, maxHeight: "82%", borderRadius: 10, padding: 18, gap: 10, overflow: "hidden" }}
      >
        <View style={{ flexDirection: "row", alignItems: "center" }}>
          <Text class="text-foreground" style={type("title")}>
            快捷键
          </Text>
          <View style={{ flex: 1 }} />
          <Button testID="help-close" size="sm" variant="secondary" onPress={props.onClose}>
            关闭
          </Button>
        </View>
        <Text class="text-muted-foreground" style={type("muted")}>
          整个流程不用鼠标也能走完；Esc 永远只退一层。
        </Text>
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

  effect(() => {
    const list = matchCommands(props.commands, query());
    matches.set(list);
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

  return (
    <View
      style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, alignItems: "center", zIndex: 60 }}
    >
      <Pressable testID="command-backdrop" label="关闭命令面板" onPress={props.onClose} style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0 }} />
      <View
        testID="command-palette"
        class="bg-background border border-border"
        style={{ width: 560, marginTop: 90, borderRadius: 10, padding: 10, gap: 8 }}
      >
        <Input
          testID="command-input"
          value={query()}
          placeholder="输入命令，或月份如 2026-11"
          onChange={(event) => query.set(event.value)}
          style={{ width: "100%", fontFamily: "sans-serif", fontSize: 13 }}
        />
        <View style={{ gap: 2 }}>
          {matches().map((command, index) => (
            <Pressable
              testID={`command-${command.id}`}
              label={command.title}
              selected={index === picked()}
              base={index === picked() ? colors.muted : undefined}
              onPress={() => run(command.id)}
              style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 8, paddingVertical: 7, borderRadius: 6 }}
            >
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
          {matches().length === 0 ? (
            <Text testID="command-empty" class="text-muted-foreground" style={type("body", { padding: 8 })}>
              没有匹配的命令；试试「相机」「2026-11」「相册」。
            </Text>
          ) : undefined}
        </View>
      </View>
    </View>
  );
}
