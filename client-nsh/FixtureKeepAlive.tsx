// A signed-in app with the real keep-alive ladder and a memory password store: the
// test signs in once, then the NAS sweeps the session (`control.expire`) and the app
// must renew it without a window. Readouts say what the session file holds.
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
import { SystemVault } from "./src/vault";
import { stubThumbLoad } from "./test/fixtures/jpeg";
import { memoryDisk } from "./test/fixtures/memory-disk";

const CONFIG: NasConfig = { url: "http://127.0.0.1:5099", account: "fixture", pageSize: 120, plaintextHosts: ["127.0.0.1:5099"] };

const session = new SessionStore("/fixture/session", "/fixture/session.key", memoryDisk());
const months = new MonthStore("/fixture/months.json", {
  async read() {
    return null;
  },
  async write() {},
  async remove() {},
});
const remember = new RememberStore("/fixture/view.json", {
  async read() {
    return null;
  },
  async write() {},
  async remove() {},
});
const vault = new SystemVault(SecureStorage.memory());
const cache = new ThumbCache(storageDisk(), 5 * 1024 * 1024, 400);
const thumbs = new ThumbService({
  cache,
  load: stubThumbLoad(() => CONFIG.url, () => "FIXTURE-SID"),
});

const sessionState = signal("none");
const storeState = signal("no");

setInterval(() => {
  void session.load().then((saved) => {
    sessionState.set(saved === null ? "none" : saved.sid === "" ? "nosid" : "sid");
  });
  void vault.load(identityOf(CONFIG.url, CONFIG.account)).then((password) => {
    storeState.set(password === null ? "no" : "yes");
  });
}, 150);

function KeepAlive() {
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
        // One keep-alive minute is one millisecond here, so a test reaches the probe
        // without spending virtual minutes on it. The ladder's arithmetic is the app's.
        timer={(fn, ms) => {
          const handle = setTimeout(fn, Math.round(ms / 60));
          return () => clearTimeout(handle);
        }}
      />
      <View style={{ position: "absolute", left: 0, bottom: 0, opacity: 0 }}>
        <Text testID="session-state">{`session:${sessionState()}`}</Text>
        <Text testID="store-state">{`store:${storeState()}`}</Text>
      </View>
    </View>
  );
}

mount(() => (
  <Window id="main" title="SynPhoNeo fixture">{KeepAlive}</Window>
));
