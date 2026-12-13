// The same app with a 5-thumbnail budget, so the LRU is visible after a dozen
// tiles: what the NAS sent is what shows, even when the cache had to drop some.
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
// The stub's JPEG is 600 bytes; five of them is the whole cache.
const cache = new ThumbCache(storageDisk(), 5 * 600, 400);
const thumbs = new ThumbService({
  cache,
  load: stubThumbLoad(() => config.url, () => "FIXTURE-SID"),
});

const state = signal("");
setInterval(() => {
  const stats = thumbs.stats();
  state.set(`entries=${stats.entries} bytes=${stats.bytes} evicted=${stats.evicted}`);
}, 150);

function Boot() {
  const ready = signal(false);
  effect(() => {
    void (async () => {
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
