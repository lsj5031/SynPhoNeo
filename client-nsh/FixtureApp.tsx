// Test harness: the real AuthGate and Library against stubbed NAS routes (see Fixture.test.tsx).
import { mount } from "nsh";
import { Window } from "nsh/desktop";
import { AuthGate } from "./src/auth";
import { SessionStore } from "./src/session";

// An empty path keeps the store in memory: tests never write session files.
const store = new SessionStore("", "");

const config = { url: "http://127.0.0.1:5099", account: "fixture", pageSize: 120 };

mount(() => (
  <Window id="main" title="SynPhoNeo fixture">
    <AuthGate config={config} store={store} />
  </Window>
));
