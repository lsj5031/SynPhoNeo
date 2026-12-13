// Same app, pages of 60: a test can reach the list's 80% threshold with one scroll.
import { mount } from "nsh";
import { Window } from "nsh/desktop";
import { AuthGate } from "./src/auth";
import { SessionStore } from "./src/session";

const store = new SessionStore("", "");

const config = { url: "http://127.0.0.1:5099", account: "fixture", pageSize: 60, plaintextHosts: ["127.0.0.1:5099"] };

mount(() => (
  <Window id="main" title="SynPhoNeo fixture">
    <AuthGate config={config} store={store} />
  </Window>
));
