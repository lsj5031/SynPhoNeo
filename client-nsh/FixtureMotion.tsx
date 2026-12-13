// The app, signed in, with thumbnails a real platform can draw: `test/fixtures/dsm.ts`
// answers a tile with a fake JPEG (bytes a decoder cannot read), so the capture of a
// move — `scripts/motion-capture.sh` — would show empty boxes. Here the service hands
// out a real picture instead, one per unit id, so tiles and the lightbox have pixels.
//
// It is not a test: no test imports it, and `nsh test` never opens it headless.
import { effect, mount, signal, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { AuthGate } from "./src/auth";
import { SessionStore } from "./src/session";
import { storageDisk, ThumbCache } from "./src/thumbcache";
import { sweepThumbCache, ThumbService } from "./src/thumbs";
import photo from "./test/fixtures/photo-png-b64.json";
import { memoryDisk } from "./test/fixtures/memory-disk";

const config = { url: "http://127.0.0.1:5099", account: "fixture", pageSize: 120, plaintextHosts: ["127.0.0.1:5099"] };

const bytes = (() => {
  const raw = atob(photo.bytes);
  const out = new Uint8Array(raw.length);
  for (let index = 0; index < raw.length; index++) out[index] = raw.charCodeAt(index);
  return out;
})();

const session = new SessionStore("/fixture/session", "/fixture/session.key", memoryDisk());
const cache = new ThumbCache(storageDisk(), 5 * 1024 * 1024, 400);
const thumbs = new ThumbService({
  cache,
  // A wave, not a bang: the first rows of a page arrive a few frames apart, as they
  // do from a NAS, so a recording shows a grid filling in rather than one cut.
  load: async (item) => {
    const wait = 60 + (item.id % 8) * 45;
    await new Promise((resolve) => setTimeout(resolve, wait));
    return bytes;
  },
});

const state = signal("");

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
  <Window id="main" title="SynPhoNeo motion">{Boot}</Window>
));
