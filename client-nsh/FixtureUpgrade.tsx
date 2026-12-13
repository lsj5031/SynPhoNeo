// The first start after the app id changed: the old folder holds the config, the
// new one is empty. The window runs the app's own upgrade and config read over an
// in-memory disk, then shows the login page that config names — so a test can see
// that the install came forward instead of asking for the address again.
import { effect, mount, signal, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { AuthGate } from "./src/auth";
import { parseConfig, type NasConfig } from "./src/config";
import { SessionStore } from "./src/session";
import { upgradeDataDir, type UpgradeDisk } from "./src/upgrade";

const OLD = "C:/Users/fixture/AppData/Roaming/com.example.synphoneo";
const NEW = "C:/Users/fixture/AppData/Roaming/io.github.lsj5031.synphoneo";

const files = new Map<string, string>([
  [
    `${OLD}/nas.config.json`,
    JSON.stringify({ url: "http://192.168.1.10:5000", account: "upgraded", pageSize: 120 }),
  ],
  [`${OLD}/view.json`, JSON.stringify({ density: "m" })],
]);

/** The old folder's files and nothing else: no config in the new one yet. */
const disk: UpgradeDisk = {
  async readText(path) {
    return files.get(path) ?? null;
  },
  async exists(path) {
    return files.has(path);
  },
  async list(path) {
    const prefix = `${path}/`;
    const found = new Map<string, { name: string; dir: boolean }>();
    for (const key of files.keys()) {
      if (!key.startsWith(prefix)) continue;
      const rest = key.slice(prefix.length);
      const cut = rest.indexOf("/");
      const name = cut === -1 ? rest : rest.slice(0, cut);
      found.set(name, { name, dir: cut !== -1 });
    }
    return [...found.values()];
  },
  async mkdir() {},
  async copy(from, to) {
    files.set(to, files.get(from) ?? "");
  },
};

const store = new SessionStore("", "");

const log = signal("");
const kept = signal("");
const config = signal<NasConfig | null>(null);

function Upgrade() {
  effect(() => {
    void (async () => {
      await upgradeDataDir(NEW, disk, (line) => log.set(line));
      kept.set(files.has(`${OLD}/nas.config.json`) ? "old-config-kept" : "old-config-gone");
      const text = await disk.readText(`${NEW}/nas.config.json`);
      if (text !== null) config.set(parseConfig(text));
    })();
  });

  return (
    <View class="flex-1 bg-background">
      <If when={config() !== null}>
        <AuthGate config={config()!} store={store} />
      </If>
      <View style={{ position: "absolute", left: 0, bottom: 0, opacity: 0 }}>
        <Text testID="upgrade-log">{`log:${log()}`}</Text>
        <Text testID="upgrade-old">{`old:${kept()}`}</Text>
      </View>
    </View>
  );
}

mount(() => (
  <Window id="main" title="SynPhoNeo fixture">{Upgrade}</Window>
));
