// Starts the way a restart does: a session snapshot already in the store, so the
// app should go straight to the grid. The store is the real SessionStore over an
// in-memory disk (the test runtime has no writable app data directory).
import { effect, mount, signal, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { AuthGate } from "./src/auth";
import { SessionStore } from "./src/session";
import { memoryDisk } from "./test/fixtures/memory-disk";

const config = { url: "http://127.0.0.1:5099", account: "fixture", pageSize: 120, plaintextHosts: ["127.0.0.1:5099"] };

const store = new SessionStore("/fixture/session", "/fixture/session.key", memoryDisk());

function Seeded() {
  const ready = signal(false);
  const failed = signal("");

  effect(() => {
    void (async () => {
      try {
        const now = Date.now();
        await store.save({
          url: config.url,
          account: config.account,
          sid: "FIXTURE-SID",
          did: "FIXTURE-DID",
          lastAccess: now,
          didAt: now,
        });
        ready.set(true);
      } catch (error) {
        failed.set(error instanceof Error ? error.message : String(error));
      }
    })();
  });

  return (
    <View class="flex-1 bg-background">
      <If when={ready()}>
        <AuthGate config={config} store={store} />
      </If>
      <If when={failed() !== ""}>
        <Text class="text-destructive">{failed()}</Text>
      </If>
    </View>
  );
}

mount(() => (
  <Window id="main" title="SynPhoNeo fixture">
    {Seeded}
  </Window>
));
