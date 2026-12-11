// The sign-in screen for the README's picture: a demo address and two demo
// accounts, so the account picker has something to show and no real NAS or
// account name is in the picture. No network is needed to draw it.
import { mount } from "nsh";
import { Window } from "nsh/desktop";
import { AuthGate } from "./src/auth";
import { type NasConfig } from "./src/config";
import { SessionStore } from "./src/session";

const CONFIG: NasConfig = {
  url: "http://192.168.1.10:5000",
  account: "home",
  pageSize: 120,
  recentAccounts: [
    { url: "http://192.168.1.10:5000", account: "home" },
    { url: "http://192.168.1.20:5001", account: "studio" },
  ],
};

const store = new SessionStore("", "");

mount(() => (
  <Window id="main" title="SynPhoNeo">
    <AuthGate config={CONFIG} store={store} />
  </Window>
));
