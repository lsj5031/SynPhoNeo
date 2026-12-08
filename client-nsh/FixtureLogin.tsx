// A first start with two remembered accounts, one of them on another NAS: the login
// page's three fields, its 「选择账号」 list and 「使用另一个账号」 are the test's subject.
import { mount } from "nsh";
import { Window } from "nsh/desktop";
import { AuthGate } from "./src/auth";
import type { NasConfig } from "./src/config";
import { SessionStore } from "./src/session";

const CONFIG: NasConfig = {
  url: "http://127.0.0.1:5099",
  account: "alpha",
  pageSize: 120,
  recentAccounts: [
    { url: "http://127.0.0.1:5099", account: "alpha" },
    { url: "http://nas2.local:5001", account: "beta" },
  ],
};

const store = new SessionStore("", "");

mount(() => (
  <Window id="main" title="SynPhoNeo fixture">
    <AuthGate config={CONFIG} store={store} save={async () => {}} />
  </Window>
));
