// The four states side by side, for docs/screenshots/button-states.png: a real
// platform draws this, so the still frame shows what a pointer and a press look
// like without a test having to hold a mouse down. Each cell paints the recipe from
// src/feedback.ts (`hoverLook`, `pressLook`, focused, faded) on the real widget.
import { mount, Text, View, type JSX, type ViewStyle } from "nsh";
import { Window } from "nsh/desktop";
import { Button } from "./components/ui/button";
import { colors } from "@/lib/ui/theme";
import { ClearCacheIcon, IconButton, X } from "./src/icons";
import { disabledLook, focusLook, hoverLook, pressLook, statefulBase } from "./src/feedback";
import { type } from "./src/typography";

const CELL = { width: 148, alignItems: "center", gap: 6 } as const;

function Cell(props: { caption: string; children: JSX.Element }) {
  return (
    <View style={CELL}>
      <Text class="text-muted-foreground" style={type("muted")}>
        {props.caption}
      </Text>
      {props.children}
    </View>
  );
}

/** A folder row and a month segment, drawn at their real sizes. */
function SampleRow(props: { style?: ViewStyle; label: string }) {
  return (
    <View
      style={{
        width: 132,
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingVertical: 5,
        paddingHorizontal: 6,
        borderRadius: 4,
        ...statefulBase(),
        ...props.style,
      }}
    >
      <Text class="text-foreground" style={type("body")}>
        {props.label}
      </Text>
      <View style={{ flex: 1 }} />
      <Text class="text-muted-foreground" style={type("muted")}>
        128
      </Text>
    </View>
  );
}

function States() {
  const selected = colors.muted;
  return (
    <View style={{ flex: 1, padding: 24, gap: 18 }} class="bg-background">
      <Text class="text-foreground" style={type("title")}>
        可点元素的四态
      </Text>

      <View style={{ flexDirection: "row", gap: 16 }}>
        <Cell caption="主按钮">
          <Button size="sm">保存并连接</Button>
        </Cell>
        <Cell caption="hover（提亮 7%）">
          <Button size="sm" style={hoverLook(colors.primary)}>
            保存并连接
          </Button>
        </Cell>
        <Cell caption="pressed（14% + 0.98）">
          <Button size="sm" style={pressLook(colors.primary)}>
            保存并连接
          </Button>
        </Cell>
        <Cell caption="focus（2pt 环）">
          <Button size="sm" style={focusLook()}>
            保存并连接
          </Button>
        </Cell>
        <Cell caption="disabled（45%）">
          <Button size="sm" disabled>
            保存并连接
          </Button>
        </Cell>
      </View>

      <View style={{ flexDirection: "row", gap: 16 }}>
        <Cell caption="chip 未选">
          <Button size="sm" variant="secondary">
            全部照片
          </Button>
        </Cell>
        <Cell caption="chip 未选 hover">
          <Button size="sm" variant="secondary" style={hoverLook(colors.secondary)}>
            全部照片
          </Button>
        </Cell>
        <Cell caption="chip 未选 pressed">
          <Button size="sm" variant="secondary" style={pressLook(colors.secondary)}>
            全部照片
          </Button>
        </Cell>
        <Cell caption="chip 选中">
          <Button size="sm">全部照片</Button>
        </Cell>
        <Cell caption="chip 选中 pressed">
          <Button size="sm" style={pressLook(colors.primary)}>
            全部照片
          </Button>
        </Cell>
      </View>

      <View style={{ flexDirection: "row", gap: 16 }}>
        <Cell caption="图标按钮">
          <IconButton label="原样" icon={ClearCacheIcon} onPress={() => {}} />
        </Cell>
        <Cell caption="hover">
          <IconButton label="hover" icon={ClearCacheIcon} style={hoverLook()} onPress={() => {}} />
        </Cell>
        <Cell caption="pressed">
          <IconButton label="pressed" icon={ClearCacheIcon} style={pressLook()} onPress={() => {}} />
        </Cell>
        <Cell caption="focus">
          <IconButton label="focus" icon={ClearCacheIcon} style={focusLook()} onPress={() => {}} />
        </Cell>
        <Cell caption="disabled">
          <IconButton label="disabled" icon={X} disabled onPress={() => {}} />
        </Cell>
      </View>

      <View style={{ flexDirection: "row", gap: 16 }}>
        <Cell caption="文件夹行">
          <SampleRow label="家庭照片" />
        </Cell>
        <Cell caption="hover">
          <SampleRow label="家庭照片" style={hoverLook()} />
        </Cell>
        <Cell caption="pressed">
          <SampleRow label="家庭照片" style={pressLook()} />
        </Cell>
        <Cell caption="选中 + hover">
          <SampleRow label="家庭照片" style={hoverLook(selected)} />
        </Cell>
        <Cell caption="focus">
          <SampleRow label="家庭照片" style={focusLook()} />
        </Cell>
      </View>

      <View style={{ flexDirection: "row", gap: 16 }}>
        <Cell caption="月份条">
          <View style={{ height: 44, justifyContent: "center", paddingHorizontal: 8, borderRadius: 4, ...statefulBase() }}>
            <Text class="text-muted-foreground" style={type("muted")}>
              2026
            </Text>
          </View>
        </Cell>
        <Cell caption="hover">
          <View
            style={{
              height: 44,
              justifyContent: "center",
              paddingHorizontal: 8,
              borderRadius: 4,
              ...statefulBase(),
              ...hoverLook(),
            }}
          >
            <Text class="text-muted-foreground" style={type("muted")}>
              2026
            </Text>
          </View>
        </Cell>
        <Cell caption="pressed">
          <View
            style={{
              height: 44,
              justifyContent: "center",
              paddingHorizontal: 8,
              borderRadius: 4,
              ...statefulBase(),
              ...pressLook(),
            }}
          >
            <Text class="text-muted-foreground" style={type("muted")}>
              2026
            </Text>
          </View>
        </Cell>
        <Cell caption="focus">
          <View
            style={{
              height: 44,
              justifyContent: "center",
              paddingHorizontal: 8,
              borderRadius: 4,
              ...statefulBase(),
              ...focusLook(),
            }}
          >
            <Text class="text-muted-foreground" style={type("muted")}>
              2026
            </Text>
          </View>
        </Cell>
        <Cell caption="disabled">
          <View
            style={{
              height: 44,
              justifyContent: "center",
              paddingHorizontal: 8,
              borderRadius: 4,
              ...statefulBase(),
              ...disabledLook(),
            }}
          >
            <Text class="text-muted-foreground" style={type("muted")}>
              2026
            </Text>
          </View>
        </Cell>
      </View>
    </View>
  );
}

mount(() => (
  <Window id="main" title="四态" defaultSize={{ width: 980, height: 620 }}>
    {States}
  </Window>
));
