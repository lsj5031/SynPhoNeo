// The DSM password, in the operating system's own secret store.
//
// One entry per NAS and account, named by the same hash `months.json` uses for its
// `identity` (`identityOf(地址, 账号)`): the key says who the password is for and
// nothing about the address, the account or the password itself. Nothing else goes in
// the store — the session's sid and did stay in the session file, where they were.
//
// `nsh-secure-storage` is one API over macOS Keychain, Windows Credential Manager,
// Linux Secret Service and Android Keystore, so no platform is special-cased here.
// A machine without a usable store (no keyring, a locked store, a missing entitlement)
// answers `unavailable` with one short reason, and the app falls back to asking for the
// password on every start. Every call is caught: a store that fails must never take the
// app down with it, and no value ever reaches a log or an error message.

import { SecureStorage, SecureStorageError } from "nsh-secure-storage";
import { rustBackend } from "nsh-secure-storage/rust";

/** Whether the platform's store can be used right now. */
export type VaultState = "ready" | "unavailable";

/** What the app needs of a password store; a fixture supplies its own. */
export interface PasswordVault {
  state(): VaultState;
  /** One short Chinese line for the form, a code at most — never a value. */
  reason(): string;
  /** Probes the store with a round trip of a random, non-secret value. */
  check(): Promise<VaultState>;
  save(identity: string, password: string): Promise<boolean>;
  load(identity: string): Promise<string | null>;
  /** True when the entry is gone; an entry that was never there counts. */
  forget(identity: string): Promise<boolean>;
}

/** The store's key for one NAS and account: the prefix and the identity hash. */
export function passwordKey(identity: string): string {
  return `dsm-password:${identity}`;
}

/** The key the probe round trip uses, so it is recognizable if a run is killed mid-probe. */
const PROBE_PREFIX = "dsm-password-probe:";

/** What each code means to someone looking at the form. */
function reasonOf(error: unknown): string {
  const code =
    error instanceof SecureStorageError
      ? error.code
      : typeof (error as { code?: unknown })?.code === "string"
        ? String((error as { code: string }).code)
        : "ERR_SECURE_STORAGE_BACKEND";
  switch (code) {
    case "ERR_SECURE_STORAGE_LOCKED":
      return `系统密钥库被锁定，先解锁这台机器（${code}）`;
    case "ERR_SECURE_STORAGE_NOT_AVAILABLE":
      return `这台机器没有可用的系统密钥库（${code}）`;
    case "ERR_SECURE_STORAGE_CORRUPT":
      return `密钥库里的密码条目已损坏，下次登录会重新写入（${code}）`;
    case "ERR_SECURE_STORAGE_KEY_INVALIDATED":
      return `密钥库的密钥已失效，下次登录会重新写入（${code}）`;
    case "ERR_SECURE_STORAGE_AUTH_CANCELLED":
    case "ERR_SECURE_STORAGE_AUTH_FAILED":
      return `密钥库要解锁才能读密码，这次没有解锁（${code}）`;
    case "ERR_SECURE_STORAGE_MISSING_ENTITLEMENT":
      return `应用缺少密钥库权限（${code}）`;
    default:
      return `系统密钥库暂时不可用（${code}）`;
  }
}

/**
 * A password store over one `SecureStorage`. The state starts `ready` and turns
 * `unavailable` on the first refused call, with the code in `reason()`; a call that
 * works later turns it back.
 */
export class SystemVault implements PasswordVault {
  private current: VaultState = "ready";
  private why = "";

  constructor(private readonly storage: SecureStorage) {}

  state(): VaultState {
    return this.current;
  }

  reason(): string {
    return this.why;
  }

  /** Called with a refusal: remembers why, and never keeps the value. */
  private refused(error: unknown): void {
    this.current = "unavailable";
    const text = reasonOf(error);
    // The code only: an error from the store names a key, never a value, and this
    // line is for whoever reads the console.
    if (this.why === "") console.error(`[vault] ${text}`);
    this.why = text;
  }

  private ready(): void {
    this.current = "ready";
    this.why = "";
  }

  async check(): Promise<VaultState> {
    // A random, non-secret value: the round trip proves write, read and delete work
    // without putting anything the app cares about in the store.
    const key = `${PROBE_PREFIX}${Date.now()}:${Math.floor(Math.random() * 1_000_000_000)}`;
    const value = `probe-${Math.floor(Math.random() * 1_000_000_000)}`;
    try {
      await this.storage.write({ key, value });
      const read = await this.storage.read({ key });
      await this.storage.delete({ key });
      if (read !== value) {
        this.refused({ code: "ERR_SECURE_STORAGE_CORRUPT" });
        return this.current;
      }
      this.ready();
      return this.current;
    } catch (error) {
      // Leave nothing behind where the store can still be told to remove it.
      try {
        await this.storage.delete({ key });
      } catch {
        // Nothing more to do: the entry was never written, or the store is gone.
      }
      this.refused(error);
      return this.current;
    }
  }

  async save(identity: string, password: string): Promise<boolean> {
    if (identity === "" || password === "") return false;
    try {
      await this.storage.write({ key: passwordKey(identity), value: password });
      this.ready();
      return true;
    } catch (error) {
      this.refused(error);
      return false;
    }
  }

  async load(identity: string): Promise<string | null> {
    if (identity === "") return null;
    try {
      const value = await this.storage.read({ key: passwordKey(identity) });
      this.ready();
      return value === null || value === "" ? null : value;
    } catch (error) {
      this.refused(error);
      return null;
    }
  }

  async forget(identity: string): Promise<boolean> {
    if (identity === "") return false;
    try {
      await this.storage.delete({ key: passwordKey(identity) });
      this.ready();
      return true;
    } catch (error) {
      this.refused(error);
      return false;
    }
  }
}

/** The app's one vault: the crate's store, built on first use. */
let shared: PasswordVault | null = null;

export function systemVault(): PasswordVault {
  if (shared !== null) return shared;
  try {
    shared = new SystemVault(new SecureStorage({ backend: rustBackend }));
  } catch (error) {
    // No Rust backend at all (a build without the crate, a platform without a store):
    // the app keeps working and asks for the password each start.
    shared = {
      state: () => "unavailable",
      reason: () => reasonOf(error),
      check: async () => "unavailable",
      save: async () => false,
      load: async () => null,
      forget: async () => false,
    };
  }
  return shared;
}
