// A signed-in app that can switch account: the session, the saved config and the
// month structure live on injected memory, so a test can watch what the switch
// cleared and what the next login wrote.
import { effect, mount, signal, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { AuthGate } from "./src/auth";
import type { NasConfig } from "./src/config";
import { identityOf, MonthStore } from "./src/months";
import { SessionStore } from "./src/session";
import { storageDisk, ThumbCache } from "./src/thumbcache";
import { ThumbService } from "./src/thumbs";
import { stubThumbLoad } from "./test/fixtures/jpeg";
import { memoryDisk } from "./test/fixtures/memory-disk";

const FIRST: NasConfig = { url: "http://127.0.0.1:5099", account: "fixture", pageSize: 120, plaintextHosts: ["127.0.0.1:5099"] };

const session = new SessionStore("/fixture/session", "/fixture/session.key", memoryDisk());

/** The month file's own disk: text in, text out, no data directory needed. */
const monthFiles = new Map<string, string>();
const monthDisk = {
  async read(path: string) {
    return monthFiles.get(path) ?? null;
  },
  async write(path: string, text: string) {
    monthFiles.set(path, text);
  },
  async remove(path: string) {
    monthFiles.delete(path);
  },
};
const months = new MonthStore("/fixture/months.json", monthDisk);

const cache = new ThumbCache(storageDisk(), 5 * 1024 * 1024, 400);
/** A cache that counts its clears: a switch of account drops it, a re-login does not. */
class SpyThumbs extends ThumbService {
  cleared = 0;

  override async clear(): Promise<number> {
    this.cleared += 1;
    return super.clear();
  }
}
const thumbs = new SpyThumbs({
  cache,
  load: stubThumbLoad(() => FIRST.url, () => "FIXTURE-SID"),
});

const savedConfig = signal<NasConfig>(FIRST);
const sessionState = signal("saved");
const configState = signal(`${FIRST.url} ${FIRST.account}`);
const identityState = signal(identityOf(FIRST.url, FIRST.account));
const monthsState = signal("none");
const clearedState = signal("0");
const cacheState = signal("0");

// Polls what the app wrote, so the readouts follow it exactly.
setInterval(() => {
  void session.load().then((saved) => {
    sessionState.set(saved === null ? "none" : saved.account);
  });
  const raw = monthFiles.get("/fixture/months.json");
  if (raw === undefined) {
    monthsState.set("none");
  } else {
    try {
      const parsed = JSON.parse(raw) as { identity?: string; total?: number };
      monthsState.set(`${parsed.identity ?? ""}:${parsed.total ?? 0}`);
    } catch {
      monthsState.set("broken");
    }
  }
  clearedState.set(String(thumbs.cleared));
  cacheState.set(String(thumbs.stats().entries));
}, 150);

function Boot() {
  const ready = signal(false);
  effect(() => {
    void (async () => {
      const now = Date.now();
      await session.save({
        url: FIRST.url,
        account: FIRST.account,
        // The stub's sid for this account: a resumed session is that account.
        sid: "FIXTURE-SID-fixture",
        did: "FIXTURE-DID",
        lastAccess: now,
        didAt: now,
      });
      sessionState.set(FIRST.account);
      ready.set(true);
    })();
  });

  return (
    <View class="flex-1 bg-background">
      <If when={ready()}>
        <AuthGate
          config={FIRST}
          store={session}
          months={months}
          thumbs={thumbs}
          save={async (config) => {
            savedConfig.set(config);
            configState.set(`${config.url} ${config.account}`);
            identityState.set(identityOf(config.url, config.account));
          }}
        />
      </If>
      {/* Read by the tests, invisible in a screenshot: screenshots of this fixture
          document the switch form, not the fixture's own readouts. */}
      <View style={{ position: "absolute", left: 0, bottom: 0, opacity: 0 }}>
        <Text testID="session-state">{`session:${sessionState()}`}</Text>
        <Text testID="config-state">{`config:${configState()}`}</Text>
        <Text testID="months-state">{`months:${monthsState()}`}</Text>
        <Text testID="thumbs-cleared">{`cleared:${clearedState()}`}</Text>
        <Text testID="thumb-entries">{`entries:${cacheState()}`}</Text>
        <Text testID="identity-state">{`identity:${identityState()}`}</Text>
      </View>
    </View>
  );
}

mount(() => (
  <Window id="main" title="SynPhoNeo fixture">{Boot}</Window>
));
