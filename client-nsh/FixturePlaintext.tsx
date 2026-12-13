// A first start on a plaintext NAS that was never confirmed: the scheme line and the
// plaintext warning are the subject, and what the app saves (the host it remembers) is
// a readout, so a test can see the yes was kept for that host alone.
import { mount, signal, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { AuthGate } from "./src/auth";
import type { NasConfig } from "./src/config";
import { SessionStore } from "./src/session";

const CONFIG: NasConfig = { url: "http://127.0.0.1:5099", account: "plain", pageSize: 120 };

const store = new SessionStore("", "");

/** What the app wrote: the address, and the hosts it holds a plaintext yes for. */
const saved = signal("none");

function Plain() {
  return (
    <View class="flex-1 bg-background">
      <AuthGate
        config={CONFIG}
        store={store}
        save={async (config) => {
          saved.set(`${config.url} ${(config.plaintextHosts ?? []).join(" ")}`);
        }}
      />
      <View style={{ position: "absolute", left: 0, bottom: 0, opacity: 0 }}>
        <Text testID="saved-hosts">{`saved:${saved()}`}</Text>
      </View>
    </View>
  );
}

mount(() => (
  <Window id="main" title="SynPhoNeo fixture">{Plain}</Window>
));
