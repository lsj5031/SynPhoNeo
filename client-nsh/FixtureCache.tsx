// A signed-in app whose thumbnails go through the cache, on the app's own storage
// (the test runtime has no data directory): a second `open` can be handed the
// storage the first one left, which is exactly what a second start does.
import { effect, mount, signal, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { AuthGate } from "./src/auth";
import { SessionStore } from "./src/session";
import { storageDisk, ThumbCache } from "./src/thumbcache";
import { sweepThumbCache, ThumbService } from "./src/thumbs";
import { stubThumbLoad } from "./test/fixtures/jpeg";
import { memoryDisk } from "./test/fixtures/memory-disk";

const config = { url: "http://127.0.0.1:5099", account: "fixture", pageSize: 120, plaintextHosts: ["127.0.0.1:5099"] };

const session = new SessionStore("/fixture/session", "/fixture/session.key", memoryDisk());
const cache = new ThumbCache(storageDisk(), 5 * 1024 * 1024, 400);
const thumbs = new ThumbService({
  cache,
  load: stubThumbLoad(() => config.url, () => "FIXTURE-SID"),
});

const state = signal("");
// The queue's high-water marks, so a test can see that a fast scroll drops what
// it went past instead of queueing all of it.
let maxPending = 0;
let maxActive = 0;
setInterval(() => {
  const stats = thumbs.stats();
  maxPending = Math.max(maxPending, stats.pending ?? 0);
  maxActive = Math.max(maxActive, stats.active ?? 0);
  state.set(
    `entries=${stats.entries} bytes=${stats.bytes} disk=${stats.hitsDisk} mem=${stats.hitsMemory} net=${stats.written} pending=${stats.pending ?? 0} maxpending=${maxPending} maxactive=${maxActive}`,
  );
}, 150);

function Boot() {
  const ready = signal(false);
  effect(() => {
    void (async () => {
      // What a real start does first: a cache a previous run set aside and never
      // finished its five seconds on is thrown away here.
      await sweepThumbCache();
      const now = Date.now();
      await session.save({
        url: config.url,
        account: config.account,
        sid: "FIXTURE-SID",
        did: "FIXTURE-DID",
        lastAccess: now,
        didAt: now,
      });
      ready.set(true);
    })();
  });

  return (
    <View class="flex-1 bg-background">
      <If when={ready()}>
        <AuthGate config={config} store={session} thumbs={thumbs} />
      </If>
      <Text testID="cache-state">{state()}</Text>
    </View>
  );
}

mount(() => (
  <Window id="main" title="SynPhoNeo fixture">{Boot}</Window>
));
