// A host like the album list: a scrolling pane with a loading line laid over it,
// beside another block. The line must centre on the pane, not on what is left of it.
import { mount, Scroll, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { Loading } from "./src/notice";

mount(() => (
  <Window id="main" title="Loading fixture">
    <View class="flex-1 bg-background" style={{ flexDirection: "row" }}>
      <View testID="pane" style={{ flex: 1, position: "relative" }}>
        <Scroll style={{ flex: 1 }}>
          <Text class="text-foreground">一行内容</Text>
        </Scroll>
        <Loading testID="pane-loading" text="正在读相册…" />
      </View>
      <View style={{ width: 160 }} />
    </View>
  </Window>
));
