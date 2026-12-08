// The controls of the app, each drawn six times: at rest, under the pointer, pressed,
// with the keyboard's ring, selected, and disabled. Every cell is the real control with
// the state's own look from `src/feedback.ts` applied — the same functions `Pressable`
// wears — so the matrix shows what the interface actually does, not a redrawing of it.
import type { JSX } from "nsh";
import { mount, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { colors } from "@/lib/ui/theme";
import { Button } from "./components/ui/button";
import { focusLook, hoverLook, pressLook } from "./src/feedback";
import { ChevronRight, DensityMedium, IconButton, X } from "./src/icons";
import { Pressable } from "./src/pressable";
import { FONT_SANS, type } from "./src/typography";

/** The six states, left to right: hover and pressed by the recipe, the rest by props. */
const STATES = ["rest", "hover", "pressed", "focus", "selected", "disabled"] as const;
type State = (typeof STATES)[number];

/** The look a state forces on a control that is otherwise the real one. */
function lookOf(state: State, base: string, ink: string = colors.foreground) {
  if (state === "hover") return hoverLook(base, ink);
  if (state === "pressed") return pressLook(base, ink);
  if (state === "focus") return focusLook();
  return {};
}

function Row(props: { name: string; render: (state: State) => JSX.Element }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 14, paddingVertical: 8 }}>
      <Text class="text-muted-foreground" style={type("body", { width: 96, fontFamily: FONT_SANS })}>
        {props.name}
      </Text>
      {STATES.map((state) => (
        <View style={{ width: 140 }}>{props.render(state)}</View>
      ))}
    </View>
  );
}

function Buttons() {
  return (
    <View class="bg-background" style={{ flex: 1, padding: 24, gap: 2 }}>
      <Text class="text-foreground" style={type("title")}>
        可点元素的状态对照
      </Text>
      <Text class="text-muted-foreground" style={type("muted", { marginBottom: 8 })}>
        rest / hover（93% 基色）/ pressed（86% + 0.98）/ focus（2 pt 内环）/ selected（accent）/ disabled（0.45）
      </Text>
      <View style={{ flexDirection: "row", gap: 14, paddingLeft: 110 }}>
        {STATES.map((state) => (
          <Text class="text-muted-foreground" style={type("muted", { width: 140 })}>
            {state}
          </Text>
        ))}
      </View>

      <Row
        name="主按钮"
        render={(state) => (
          <Button size="sm" style={lookOf(state, colors.primary)} selected={state === "selected"} disabled={state === "disabled"}>
            登录
          </Button>
        )}
      />
      <Row
        name="次级按钮"
        render={(state) => (
          <Button
            size="sm"
            variant="secondary"
            style={lookOf(state, colors.card)}
            selected={state === "selected"}
            disabled={state === "disabled"}
          >
            刷新
          </Button>
        )}
      />
      <Row
        name="图标按钮"
        render={(state) => (
          <IconButton
            label="密度"
            icon={DensityMedium}
            style={lookOf(state, "transparent")}
            active={state === "selected"}
            disabled={state === "disabled"}
            onPress={() => {}}
          />
        )}
      />
      <Row
        name="筛选 chip"
        render={(state) => (
          <Button
            size="sm"
            variant="secondary"
            style={lookOf(state, colors.card)}
            selected={state === "selected"}
            disabled={state === "disabled"}
          >
            2023 ×
          </Button>
        )}
      />
      <Row
        name="文件夹行"
        render={(state) => (
          <Pressable
            label="旅行"
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              paddingHorizontal: 6,
              paddingVertical: 5,
              borderRadius: 4,
              ...lookOf(state, colors.muted),
            }}
            selected={state === "selected"}
            base={colors.muted}
            disabled={state === "disabled"}
          >
            <Text class="text-foreground" style={type("body")}>
              旅行
            </Text>
            <View style={{ flex: 1 }} />
            <Text class="text-muted-foreground" style={type("muted")}>
              80
            </Text>
          </Pressable>
        )}
      />
      <Row
        name="缩略图格"
        render={(state) => (
          <Pressable
            label="IMG_00001.jpg"
            style={{ height: 56, borderRadius: 6, ...lookOf(state, colors.muted) }}
            base={colors.muted}
            selected={state === "selected"}
            disabled={state === "disabled"}
          />
        )}
      />
      <Row
        name="关闭（图标）"
        render={(state) => (
          <IconButton
            label="关闭"
            icon={X}
            style={lookOf(state, "transparent")}
            active={state === "selected"}
            disabled={state === "disabled"}
            onPress={() => {}}
          />
        )}
      />
      <Row
        name="展开箭头"
        render={(state) => (
          <IconButton
            label="展开"
            icon={ChevronRight}
            tone="muted"
            style={lookOf(state, "transparent")}
            disabled={state === "disabled"}
            onPress={() => {}}
          />
        )}
      />
      <View style={{ height: 12 }} />
      <Text testID="matrix-note" class="text-muted-foreground" style={type("muted")}>
        disabled 的格子只有 0.45 的不透明度，也没有指针与按下反馈。
      </Text>
    </View>
  );
}

mount(() => (
  <Window id="main" title="SynPhoNeo fixture">
    <Buttons />
  </Window>
));
