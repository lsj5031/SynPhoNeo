// A signed-in app whose session file the test can watch: 退出 must empty it.
import { effect, mount, signal, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { AuthGate } from "./src/auth";
import { SessionStore } from "./src/session";
import { memoryDisk } from "./test/fixtures/memory-disk";

const config = { url: "http://127.0.0.1:5099", account: "fixture", pageSize: 120, plaintextHosts: ["127.0.0.1:5099"] };

const store = new SessionStore("/fixture/session", "/fixture/session.key", memoryDisk());
const state = signal("saved");

// Polls the store, so the readout follows what the app actually wrote.
setInterval(() => {
  void store.load().then((session) => state.set(session === null ? "none" : "saved"));
}, 150);

function Boot() {
  const ready = signal(false);
  effect(() => {
    void (async () => {
      const now = Date.now();
      await store.save({
        url: config.url,
        account: config.account,
        sid: "FIXTURE-SID",
        did: "FIXTURE-DID",
        lastAccess: now,
        didAt: now,
      });
      state.set("saved");
      ready.set(true);
    })();
  });

  return (
    <View class="flex-1 bg-background">
      <If when={ready()}>
        <AuthGate config={config} store={store} />
      </If>
      <Text testID="session-state">{state()}</Text>
    </View>
  );
}

mount(() => (
  <Window id="main" title="SynPhoNeo fixture">{Boot}</Window>
));
