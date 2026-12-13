// A signed-in app that already has a facet snapshot on this machine — what a second
// start looks like. The store is handed in (the test runtime has no data directory),
// written once before the app renders.
import { effect, mount, signal, View } from "nsh";
import { Window } from "nsh/desktop";
import { AuthGate } from "./src/auth";
import { FacetStore, FACET_COLLAPSE, type FacetSnapshot } from "./src/facets";
import { identityOf } from "./src/months";
import { SessionStore } from "./src/session";
import { memoryDisk } from "./test/fixtures/memory-disk";
import { FACET_CAMERAS, FACET_LENSES, FACET_TYPES } from "./test/fixtures/dsm";

const config = { url: "http://127.0.0.1:5099", account: "fixture", pageSize: 120, plaintextHosts: ["127.0.0.1:5099"] };

const files = new Map<string, string>();
const disk = {
  async read(path: string) {
    return files.get(path) ?? null;
  },
  async write(path: string, text: string) {
    files.set(path, text);
  },
  async remove(path: string) {
    files.delete(path);
  },
};

const store = new FacetStore("/fixture/facets.json", disk);
const session = new SessionStore("/fixture/session", "/fixture/session.key", memoryDisk());

/** The snapshot the last run would have left: options and counts, written an hour ago. */
export const SNAPSHOT: FacetSnapshot = {
  version: 1,
  identity: identityOf(config.url, config.account),
  createdAt: Date.now() - 60 * 60 * 1000,
  cameras: FACET_CAMERAS.map((camera) => ({ id: camera.id, name: camera.name })),
  lenses: FACET_LENSES.map((lens) => ({ id: lens.id, name: lens.name })),
  types: FACET_TYPES.map((type) => ({ id: type.id, name: type.name })),
  counts: {
    "camera:180": FACET_CAMERAS[0].count,
    "camera:181": FACET_CAMERAS[1].count,
    "camera:179": FACET_CAMERAS[2].count,
    "lens:89@0": FACET_LENSES[0].count,
    "lens:90@0": FACET_LENSES[1].count,
    "type:0": FACET_TYPES[0].count,
    "type:1": FACET_TYPES[1].count,
  },
};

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
      await store.save(SNAPSHOT);
      ready.set(true);
    })();
  });

  return (
    <View class="flex-1 bg-background">
      <If when={ready()}>
        <AuthGate config={config} store={session} facets={store} />
      </If>
    </View>
  );
}

mount(() => (
  <Window id="main" title="SynPhoNeo fixture">{Boot}</Window>
));

export { FACET_COLLAPSE };
