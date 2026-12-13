// Test harness: the real AuthGate and Library against stubbed NAS routes (see Fixture.test.tsx).
import { mount } from "nsh";
import { Window } from "nsh/desktop";
import { AuthGate } from "./src/auth";
import { SessionStore } from "./src/session";
import type { PasswordVault } from "./src/vault";

// An empty path keeps the store in memory: tests never write session files.
const store = new SessionStore("", "");

// The OS password store is shared with the machine it runs on. A password another
// test (or a developer's run) saved there would let this fixture log in silently and
// never show the form, so it gets a store that remembers nothing.
const vault: PasswordVault = {
  state: () => "unavailable",
  reason: () => "",
  check: async () => "unavailable",
  save: async () => false,
  load: async () => null,
  forget: async () => true,
};

const config = { url: "http://127.0.0.1:5099", account: "fixture", pageSize: 120, plaintextHosts: ["127.0.0.1:5099"] };

mount(() => (
  <Window id="main" title="SynPhoNeo fixture">
    <AuthGate config={config} store={store} vault={vault} />
  </Window>
));
