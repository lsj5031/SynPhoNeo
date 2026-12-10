import { effect, mount, signal, Text, View } from "nsh";
import { currentWindow, Window, windowState } from "nsh/desktop";
import { Input } from "nsh/base";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { AuthGate } from "./src/auth";
import {
  CONFIG_HINT,
  ConfigMissingError,
  loadConfig,
  parseConfig,
  resolveAddress,
  saveConfig,
  type NasConfig,
} from "./src/config";
import { messageOf } from "./src/shared";
import { sweepThumbCache } from "./src/thumbs";
import { FONT_SANS, type } from "./src/typography";

const PAD = 16;
const GAP = 8;

function App() {
  /**
   * The Windows host reports the window and the screen in device pixels while it draws
   * at the display's scale (2 on a 200% screen). A saved placement of 1849 units then
   * draws 3698 pixels, and half the window hangs off the screen — a right-hand year axis
   * included. Fit the window to the screen in the units the drawing uses, once.
   */
  let fitted = false;
  effect(() => {
    if (fitted) return;
    const state = windowState();
    const display = state?.display;
    if (!state || !display) return;
    fitted = true;
    const scale = state.scaleFactor > 0 ? state.scaleFactor : 1;
    const room = display.visibleBounds;
    const width = Math.min(state.bounds.size.width, Math.floor(room.size.width / scale));
    const height = Math.min(state.bounds.size.height, Math.floor(room.size.height / scale));
    if (width >= state.bounds.size.width - 1 && height >= state.bounds.size.height - 1) return;
    console.log(`[window] fitting ${state.bounds.size.width}x${state.bounds.size.height} to ${width}x${height} at scale ${scale}`);
    currentWindow()?.setBounds({
      origin: { x: room.origin.x, y: room.origin.y },
      size: { width, height },
    });
  });
  const config = signal<NasConfig | null>(null);
  const status = signal<"booting" | "setup" | "ready" | "error">("booting");
  const errorText = signal("");
  // The first-run form: a NAS address and the account, never the password.
  const urlDraft = signal("");
  const accountDraft = signal("");
  const formError = signal("");
  const saving = signal(false);

  async function boot() {
    try {
      // A clear cache whose five seconds never finished left a directory aside:
      // this start is what throws it away, so they cannot pile up.
      await sweepThumbCache();
      config.set(await loadConfig());
      status.set("ready");
    } catch (error) {
      if (error instanceof ConfigMissingError) {
        status.set("setup");
        return;
      }
      errorText.set(messageOf(error));
      status.set("error");
      console.error(`[synphoneo] 启动失败: ${messageOf(error)}`);
    }
  }

  effect(() => {
    void boot();
  });

  async function submitForm() {
    if (saving()) return;
    formError.set("");
    // The same checks the file goes through, so a bad address is caught here.
    let parsed: NasConfig;
    try {
      parsed = parseConfig(
        JSON.stringify({ url: resolveAddress(urlDraft()), account: accountDraft().trim() }),
      );
    } catch (error) {
      formError.set(messageOf(error));
      return;
    }
    saving.set(true);
    try {
      await saveConfig(parsed);
      config.set(parsed);
      status.set("ready");
    } catch (error) {
      formError.set(`存不了配置：${messageOf(error)}`);
    } finally {
      saving.set(false);
    }
  }

  return (
    <View class="flex-1 bg-background">
      <If when={status() === "booting"}>
        <View style={{ flex: 1 }}>
          <View
            class="flex-row items-center border-b border-border"
            style={{ paddingHorizontal: PAD, paddingVertical: 10 }}
          >
            <Text class="text-foreground" style={type("title")}>
              SynPhoNeo
            </Text>
            <Text class="text-muted-foreground" style={type("muted", { marginLeft: 12 })}>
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

      {/* First start, or a config the app cannot use: ask for the two things it
          needs. The password comes after this, in the login the app always had. */}
      <If when={status() === "setup"}>
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 32, gap: 12 }}>
          <Text class="text-foreground" style={type("title")}>
            填一下 NAS 的地址
          </Text>
          <Text class="text-muted-foreground" style={type("body")}>
            只需要地址和账号，密码在后面登录时再输；这两项存在本机的应用数据目录里。
          </Text>
          <View style={{ width: 420, gap: 8 }}>
            <Text class="text-muted-foreground" style={type("body")}>
              NAS 地址
            </Text>
            <Input
              testID="setup-url"
              value={urlDraft()}
              placeholder="192.168.1.10:5000"
              onChange={(event) => urlDraft.set(event.value)}
              onSubmit={() => void submitForm()}
              style={{ fontFamily: FONT_SANS, fontSize: 13 }}
            />
            <Text class="text-muted-foreground" style={type("body")}>
              登录账号
            </Text>
            <Input
              testID="setup-account"
              value={accountDraft()}
              placeholder="账号"
              onChange={(event) => accountDraft.set(event.value)}
              onSubmit={() => void submitForm()}
              style={{ fontFamily: FONT_SANS, fontSize: 13 }}
            />
          </View>
          <If when={formError() !== ""}>
            <Text testID="setup-error" class="text-destructive" style={type("body")}>
              {formError()}
            </Text>
          </If>
          <Button testID="setup-save" onPress={() => void submitForm()}>
            {saving() ? "保存中…" : "保存并连接"}
          </Button>
        </View>
      </If>

      <If when={status() === "error"}>
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 32, gap: 12 }}>
          <Text class="text-foreground" style={type("title")}>
            没能连上 NAS
          </Text>
          <Text class="text-muted-foreground" style={type("body")}>
            {errorText()}
          </Text>
          <Text class="text-muted-foreground" style={type("muted")}>
            {CONFIG_HINT}
          </Text>
          <View style={{ flexDirection: "row", gap: 8 }}>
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
            <Button
              variant="secondary"
              onPress={() => {
                formError.set("");
                status.set("setup");
              }}
            >
              改地址
            </Button>
          </View>
        </View>
      </If>

      <If when={status() === "ready" && config() !== null}>
        <AuthGate config={config()!} />
      </If>
    </View>
  );
}

mount(() => (
  <Window
    id="main"
    title="SynPhoNeo"
    defaultSize={{ width: 1280, height: 860 }}
    minSize={{ width: 960, height: 640 }}
    restoreBounds
  >
    {App}
  </Window>
));
