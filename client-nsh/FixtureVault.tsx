// A login form over an in-memory password store: what the vault kept, and whether
// the password ever reached a file this app writes. The readouts are invisible (the
// screenshots of this fixture are not about them) but readable by a test.
import { mount, signal, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { SecureStorage } from "nsh-secure-storage";
import { AuthGate } from "./src/auth";
import type { NasConfig } from "./src/config";
import { identityOf, MonthStore } from "./src/months";
import { RememberStore } from "./src/remember";
import { SessionStore } from "./src/session";
import { storageDisk, ThumbCache } from "./src/thumbcache";
import { ThumbService } from "./src/thumbs";
import { passwordKey, SystemVault } from "./src/vault";
import { stubThumbLoad } from "./test/fixtures/jpeg";
import { memoryDisk } from "./test/fixtures/memory-disk";

const CONFIG: NasConfig = { url: "http://127.0.0.1:5099", account: "fixture", pageSize: 120, plaintextHosts: ["127.0.0.1:5099"] };

const sessionDisk = memoryDisk();
const session = new SessionStore("/fixture/session", "/fixture/session.key", sessionDisk);
const monthFiles = new Map<string, string>();
const months = new MonthStore("/fixture/months.json", {
  async read(path) {
    return monthFiles.get(path) ?? null;
  },
  async write(path, text) {
    monthFiles.set(path, text);
  },
  async remove(path) {
    monthFiles.delete(path);
  },
});
const viewFiles = new Map<string, string>();
const remember = new RememberStore("/fixture/view.json", {
  async read(path) {
    return viewFiles.get(path) ?? null;
  },
  async write(path, text) {
    viewFiles.set(path, text);
  },
  async remove(path) {
    viewFiles.delete(path);
  },
});
const vault = new SystemVault(SecureStorage.memory());
const cache = new ThumbCache(storageDisk(), 5 * 1024 * 1024, 400);
const thumbs = new ThumbService({
  cache,
  load: stubThumbLoad(() => CONFIG.url, () => "FIXTURE-SID"),
});

const stored = signal("no");
const leak = signal("no");
const logs = signal("clean");
const keyShape = signal("bad");
const vaultState = signal("ready");

// Every line the app logs, kept so the test can prove the password never rides on one.
const logged: string[] = [];
const pass = console.log;
const fail = console.error;
console.log = (...args: unknown[]) => {
  logged.push(args.map((arg) => String(arg)).join(" "));
  pass(...args);
};
console.error = (...args: unknown[]) => {
  logged.push(args.map((arg) => String(arg)).join(" "));
  fail(...args);
};

// Polls the store and every file the app wrote. The password is never written in
// this file: it is read back from the store, where it belongs, and searched for.
setInterval(() => {
  void (async () => {
    const identity = identityOf(CONFIG.url, CONFIG.account);
    const password = await vault.load(identity);
    stored.set(password === null ? "no" : "yes");
    vaultState.set(vault.state());
    const key = passwordKey(identity);
    keyShape.set(
      key === `dsm-password:${identity}` &&
        identity.length === 64 &&
        !key.includes(CONFIG.account) &&
        !key.includes(CONFIG.url) &&
        (password === null || !key.includes(password))
        ? "ok"
        : "bad",
    );
    if (password === null || password === "") {
      leak.set("no");
      logs.set("clean");
      return;
    }
    logs.set(logged.some((line) => line.includes(password)) ? "leak" : "clean");
    const decoder = new TextDecoder();
    const texts = [
      ...[...sessionDisk.files.values()].map((bytes) => decoder.decode(bytes)),
      ...monthFiles.values(),
      ...viewFiles.values(),
    ];
    leak.set(texts.some((text) => text.includes(password)) ? "yes" : "no");
  })();
}, 150);

function Vault() {
  return (
    <View class="flex-1 bg-background">
      <AuthGate
        config={CONFIG}
        store={session}
        months={months}
        remember={remember}
        thumbs={thumbs}
        vault={vault}
        save={async () => {}}
      />
      <View style={{ position: "absolute", left: 0, bottom: 0, opacity: 0 }}>
        <Text testID="store-state">{`store:${stored()}`}</Text>
        <Text testID="leak-state">{`leak:${leak()}`}</Text>
        <Text testID="logs-state">{`logs:${logs()}`}</Text>
        <Text testID="key-state">{`key:${keyShape()}`}</Text>
        <Text testID="vault-state">{`vault:${vaultState()}`}</Text>
      </View>
    </View>
  );
}

mount(() => (
  <Window id="main" title="SynPhoNeo fixture">{Vault}</Window>
));
