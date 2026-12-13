// A machine whose system keychain cannot be used (no Secret Service on Linux, a
// locked store): the app must log in anyway and say, in one line, why the password
// will not be kept.
import { mount, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { AuthGate } from "./src/auth";
import type { NasConfig } from "./src/config";
import { MonthStore } from "./src/months";
import { SessionStore } from "./src/session";
import type { PasswordVault, VaultState } from "./src/vault";
import { memoryDisk } from "./test/fixtures/memory-disk";

const CONFIG: NasConfig = { url: "http://127.0.0.1:5099", account: "fixture", pageSize: 120, plaintextHosts: ["127.0.0.1:5099"] };

/** Every call refuses, the way a store without a keyring answers. */
const down: PasswordVault = {
  state: (): VaultState => "unavailable",
  reason: () => "这台机器没有可用的系统密钥库（ERR_SECURE_STORAGE_NOT_AVAILABLE）",
  check: async () => "unavailable",
  save: async () => false,
  load: async () => null,
  forget: async () => false,
};

const session = new SessionStore("/fixture/session", "/fixture/session.key", memoryDisk());
const months = new MonthStore("/fixture/months.json", {
  async read() {
    return null;
  },
  async write() {},
  async remove() {},
});

function VaultDown() {
  return (
    <View class="flex-1 bg-background">
      <AuthGate config={CONFIG} store={session} months={months} vault={down} />
    </View>
  );
}

mount(() => (
  <Window id="main" title="SynPhoNeo fixture">{VaultDown}</Window>
));
