// A signed-in app that was left inside an album, scrolled down: the view file says
// so, and the password is in the store. A test ends the session (the compressed
// keep-alive probe answers 119) and watches where the re-login comes back to.
import { effect, mount, signal, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { SecureStorage } from "nsh-secure-storage";
import { AuthGate } from "./src/auth";
import type { NasConfig } from "./src/config";
import { identityOf } from "./src/months";
import { RememberStore, type RememberedView } from "./src/remember";
import { SessionStore } from "./src/session";
import { SystemVault } from "./src/vault";
import { memoryDisk } from "./test/fixtures/memory-disk";

const CONFIG: NasConfig = { url: "http://127.0.0.1:5099", account: "fixture", pageSize: 120, plaintextHosts: ["127.0.0.1:5099"] };
export const PASSWORD = "fixture-password";
/** The album the app was left in, and how far down it was. */
const ALBUM_ID = 500;
const ALBUM_SCROLL = 700;

const session = new SessionStore("/fixture/session", "/fixture/session.key", memoryDisk());
const vault = new SystemVault(SecureStorage.memory());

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

const VIEW: RememberedView = {
  version: 2,
  view: "albums",
  place: { kind: "albums", albumId: ALBUM_ID, name: "册" },
  facetSort: "count",
  density: "medium",
  filter: { tagIds: [], keyword: "" },
  year: 2026,
  month: 8,
  itemIndex: 0,
  albumId: ALBUM_ID,
  albumScroll: ALBUM_SCROLL,
};

const sessionState = signal("none");
const storeState = signal("no");
const viewState = signal("none");

setInterval(() => {
  void session.load().then((saved) => {
    sessionState.set(saved === null ? "none" : saved.sid === "" ? "nosid" : "sid");
  });
  void vault.load(identityOf(CONFIG.url, CONFIG.account)).then((password) => {
    storeState.set(password === null ? "no" : "yes");
  });
  void remember.load().then((view) => {
    viewState.set(view === null ? "none" : `${view.place?.kind ?? ""}:${view.albumId ?? 0}:${view.albumScroll ?? 0}`);
  });
}, 150);

function Boot() {
  const ready = signal(false);

  effect(() => {
    void (async () => {
      const now = Date.now();
      await session.save({
        url: CONFIG.url,
        account: CONFIG.account,
        // The stub's sid for this account: a resumed session is that account.
        sid: "FIXTURE-SID-fixture",
        did: "FIXTURE-DID",
        lastAccess: now,
        didAt: now,
      });
      await vault.save(identityOf(CONFIG.url, CONFIG.account), PASSWORD);
      await remember.save(VIEW);
      ready.set(true);
    })();
  });

  return (
    <View class="flex-1 bg-background">
      <If when={ready()}>
        <AuthGate
          config={CONFIG}
          store={session}
          remember={remember}
          vault={vault}
          save={async () => {}}
          // One keep-alive minute is one millisecond, so the probe comes without
          // waiting a virtual five minutes for it.
          timer={(fn, ms) => {
            const handle = setTimeout(fn, Math.round(ms / 60));
            return () => clearTimeout(handle);
          }}
        />
      </If>
      <View style={{ position: "absolute", left: 0, bottom: 0, opacity: 0 }}>
        <Text testID="session-state">{`session:${sessionState()}`}</Text>
        <Text testID="store-state">{`store:${storeState()}`}</Text>
        <Text testID="view-state">{`view:${viewState()}`}</Text>
      </View>
    </View>
  );
}

mount(() => (
  <Window id="main" title="SynPhoNeo fixture">{Boot}</Window>
));
