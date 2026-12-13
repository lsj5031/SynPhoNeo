// A first start with two remembered accounts, one of them on another NAS: the login
// page's three fields, its 「选择账号」 list and 「使用另一个账号」 are the test's subject.
// What the form saves is kept in a readout, so a test can see the pair that would be
// written for the next start.
import { mount, signal, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { AuthGate } from "./src/auth";
import { type NasConfig, recentAccountsOf } from "./src/config";
import { SessionStore } from "./src/session";

const CONFIG: NasConfig = {
  url: "http://127.0.0.1:5099",
  account: "alpha",
  pageSize: 120,
  // Both fixture NASes were confirmed once each: the tests about the list and the
  // fields are not the place for the warning (test/plaintext.test.tsx is).
  plaintextHosts: ["127.0.0.1:5099", "nas2.local:5001"],
  recentAccounts: [
    { url: "http://127.0.0.1:5099", account: "alpha" },
    { url: "http://nas2.local:5001", account: "beta" },
  ],
};

const store = new SessionStore("", "");

/** What the app wrote after a login: the address, the account, and the list it keeps. */
const saved = signal("none");

function Login() {
  return (
    <View class="flex-1 bg-background">
      <AuthGate
        config={CONFIG}
        store={store}
        save={async (config) => {
          saved.set(
            [
              config.url,
              config.account,
              ...recentAccountsOf(config).map((entry) => `${entry.account}@${entry.url}`),
            ].join(" "),
          );
        }}
      />
      <View style={{ position: "absolute", left: 0, bottom: 0, opacity: 0 }}>
        <Text testID="saved-config">{`saved:${saved()}`}</Text>
      </View>
    </View>
  );
}

mount(() => (
  <Window id="main" title="SynPhoNeo fixture">{Login}</Window>
));
