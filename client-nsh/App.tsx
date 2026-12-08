import { colorScheme, effect, mount, signal, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { isDark } from "@/lib/ui/theme";
import { CONFIG_HINT, loadConfig } from "./src/config";
import { Library } from "./src/library";
import { messageOf, startedAt } from "./src/shared";
import { SynologyPhotos } from "./src/synology";

const PAD = 16;
const GAP = 8;

function App() {
  const client = signal<SynologyPhotos | null>(null);
  const status = signal<"booting" | "ready" | "error">("booting");
  const errorText = signal("");

  async function boot() {
    try {
      const config = await loadConfig();
      const photosClient = new SynologyPhotos(config);
      await photosClient.login();
      console.log(`[perf] login ${Date.now() - startedAt}ms`);
      console.log(`[theme] colorScheme=${colorScheme()} dark=${isDark()}`);
      client.set(photosClient);
      status.set("ready");
    } catch (error) {
      errorText.set(messageOf(error));
      status.set("error");
      console.error(`[synphoneo] 启动失败: ${messageOf(error)}`);
    }
  }

  effect(() => {
    void boot();
  });

  return (
    <View class="flex-1 bg-background">
      <If when={status() === "booting"}>
        <View style={{ flex: 1 }}>
          <View
            class="flex-row items-center border-b border-border"
            style={{ paddingHorizontal: PAD, paddingVertical: 10 }}
          >
            <Text class="text-foreground" style={{ fontSize: 15, fontWeight: "600" }}>
              SynPhoNeo
            </Text>
            <Text class="text-muted-foreground" style={{ fontSize: 12, marginLeft: 12 }}>
              连接 NAS…
            </Text>
          </View>
          <View style={{ padding: PAD, flexDirection: "row", flexWrap: "wrap", gap: GAP }}>
            <Skeleton style={{ width: 160, height: 160, borderRadius: 6 }} />
            <Skeleton style={{ width: 160, height: 160, borderRadius: 6 }} />
            <Skeleton style={{ width: 160, height: 160, borderRadius: 6 }} />
            <Skeleton style={{ width: 160, height: 160, borderRadius: 6 }} />
            <Skeleton style={{ width: 160, height: 160, borderRadius: 6 }} />
            <Skeleton style={{ width: 160, height: 160, borderRadius: 6 }} />
          </View>
        </View>
      </If>

      <If when={status() === "error"}>
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 32, gap: 12 }}>
          <Text class="text-foreground" style={{ fontSize: 15, fontWeight: "600" }}>
            没能连上 NAS
          </Text>
          <Text class="text-muted-foreground" style={{ fontSize: 13 }}>
            {errorText()}
          </Text>
          <Text class="text-muted-foreground" style={{ fontSize: 12 }}>
            {CONFIG_HINT}
          </Text>
          <Button
            variant="secondary"
            onPress={() => {
              status.set("booting");
              errorText.set("");
              void boot();
            }}
          >
            重试
          </Button>
        </View>
      </If>

      <If when={status() === "ready" && client() !== null}>
        <Library client={client()!} />
      </If>
    </View>
  );
}

mount(() => (
  <Window id="main" title="SynPhoNeo">
    {App}
  </Window>
));
