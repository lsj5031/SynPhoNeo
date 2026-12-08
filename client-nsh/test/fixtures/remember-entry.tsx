// The app as a restart finds it: a session snapshot and a view both already on
// disk, so a test sees what the app does with a remembered view before any input.
import { effect, mount, signal, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { AuthGate } from "../../src/auth";
import { RememberStore, type RememberedView } from "../../src/remember";
import { SessionStore } from "../../src/session";
import { memoryDisk } from "./memory-disk";
import { memoryTextDisk } from "./memory-text-disk";

const config = { url: "http://127.0.0.1:5099", account: "fixture", pageSize: 120 };

export function mountRemember(seed: RememberedView) {
  const session = new SessionStore("/fixture/session", "/fixture/session.key", memoryDisk());
  const viewed = memoryTextDisk();
  // Every write the app makes lands here, so a test can read what it remembers.
  const saved = signal("");
  const store = new RememberStore("/fixture/view.json", viewed, (view) => saved.set(JSON.stringify(view)));

  function Boot() {
    const ready = signal(false);
    effect(() => {
      void (async () => {
        const now = Date.now();
        await session.save({
          url: config.url,
          account: config.account,
          sid: "FIXTURE-SID",
          did: "FIXTURE-DID",
          lastAccess: now,
          didAt: now,
        });
        await store.save(seed);
        // The seed is not "what the app remembered": only its own writes count.
        saved.set("");
        ready.set(true);
      })();
    });

    return (
      <View class="flex-1 bg-background">
        <If when={ready()}>
          <AuthGate config={config} store={session} remember={store} />
        </If>
        <Text testID="saved-view">{saved()}</Text>
      </View>
    );
  }

  mount(() => (
    <Window id="main" title="SynPhoNeo fixture">{Boot}</Window>
  ));
}
