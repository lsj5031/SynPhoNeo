// The login form against a NAS that never answers. The request deadline is short
// here so the test sees the error state instead of waiting the app's own deadline.
import { mount } from "nsh";
import { Window } from "nsh/desktop";
import { AuthGate } from "./src/auth";
import type { NasConfig } from "./src/config";
import { SessionStore } from "./src/session";

const CONFIG: NasConfig = {
  url: "http://127.0.0.1:5099",
  account: "fixture",
  pageSize: 120,
  plaintextHosts: ["127.0.0.1:5099"],
};
const DEADLINE_MS = 800;

const store = new SessionStore("", "");

mount(() => (
  <Window id="main" title="SynPhoNeo timeout fixture">
    <AuthGate config={CONFIG} store={store} save={async () => {}} requestTimeoutMs={DEADLINE_MS} />
  </Window>
));
