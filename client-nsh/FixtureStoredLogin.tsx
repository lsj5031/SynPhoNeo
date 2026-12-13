// A start on a machine that kept the password: the store holds it, the session file
// is empty (a day away, a fresh install of the app's own files). The client must sign
// in with it and open the library, with no password field on the way. The password it
// keeps is stale on purpose, so a NAS that refuses it has somewhere to land.
import { effect, mount, signal, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { SecureStorage } from "nsh-secure-storage";
import { AuthGate } from "./src/auth";
import type { NasConfig } from "./src/config";
import { identityOf } from "./src/months";
import { SessionStore } from "./src/session";
import { SystemVault } from "./src/vault";
import { memoryDisk } from "./test/fixtures/memory-disk";

const CONFIG: NasConfig = { url: "http://127.0.0.1:5099", account: "fixture", pageSize: 120, plaintextHosts: ["127.0.0.1:5099"] };

/** What the store kept from an earlier run; the stub decides whether it still works. */
const STALE = "an-old-password";

const session = new SessionStore("/fixture/session", "/fixture/session.key", memoryDisk());
const vault = new SystemVault(SecureStorage.memory());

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

function Boot() {
  const ready = signal(false);

  effect(() => {
    void (async () => {
      await vault.save(identityOf(CONFIG.url, CONFIG.account), STALE);
      ready.set(true);
    })();
  });

  return (
    <View class="flex-1 bg-background">
      <If when={ready()}>
        <AuthGate config={CONFIG} store={session} vault={vault} />
      </If>
      <View style={{ position: "absolute", left: 0, bottom: 0, opacity: 0 }}>
        <Text testID="session-state">{`session:${sessionState()}`}</Text>
        <Text testID="store-state">{`store:${storeState()}`}</Text>
      </View>
    </View>
  );
}

mount(() => (
  <Window id="main" title="SynPhoNeo fixture">{Boot}</Window>
));
