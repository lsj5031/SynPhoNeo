// The password vault, over stores that live in memory: what is written, under which
// key, what a refused store answers, and that nothing else is left behind. The real
// Credential Manager is never touched here (`docs/credentials.md` has the real run).
import { expect, test } from "nsh/test";
import { SecureStorage, SecureStorageError, type StorageBackend } from "nsh-secure-storage";
import { identityOf } from "../src/months";
import { passwordKey, SystemVault } from "../src/vault";

const ADDRESS = "http://192.168.1.10:5000";
const ACCOUNT = "lsj";
const PASSWORD = "fixture-password-9f2c";
const IDENTITY = identityOf(ADDRESS, ACCOUNT);

/** A store whose every call is refused with `code`, as Linux without a keyring is. */
function refused(code: string): SecureStorage {
  const fail = async (): Promise<never> => {
    throw new SecureStorageError(code, "the store is not usable here");
  };
  const backend: StorageBackend = {
    read: fail,
    write: fail,
    delete: fail,
    containsKey: fail,
    readAll: fail,
    deleteAll: fail,
    isProtectedDataAvailable: async () => false,
    onProtectedDataChange: () => {
      throw new SecureStorageError(code, "no change events");
    },
  };
  return new SecureStorage({ backend: () => backend });
}

test("a password is saved, loaded and forgotten", async () => {
  const store = SecureStorage.memory();
  const vault = new SystemVault(store);

  expect(await vault.save(IDENTITY, PASSWORD)).toBe(true);
  expect(await vault.load(IDENTITY)).toBe(PASSWORD);
  expect(vault.state()).toBe("ready");

  expect(await vault.forget(IDENTITY)).toBe(true);
  expect(await vault.load(IDENTITY)).toBeNull();
});

test("the key is the prefix and the identity hash, and names no address, account or password", async () => {
  const key = passwordKey(IDENTITY);
  expect(key.startsWith("dsm-password:")).toBe(true);
  expect(/^dsm-password:[0-9a-f]{64}$/.test(key)).toBe(true);
  expect(key.includes(ADDRESS)).toBe(false);
  expect(key.includes(ACCOUNT)).toBe(false);
  expect(key.includes(PASSWORD)).toBe(false);

  // The store holds that one key, and nothing that reads back as the address or account.
  const store = SecureStorage.memory();
  const vault = new SystemVault(store);
  await vault.save(IDENTITY, PASSWORD);
  const entries = await store.readAll();
  expect(entries.map((entry) => entry.key)).toEqual([key]);
  expect(entries[0].key.includes(ADDRESS)).toBe(false);
  expect(entries[0].key.includes(ACCOUNT)).toBe(false);
});

test("check() proves the round trip works and leaves no probe entry behind", async () => {
  const store = SecureStorage.memory();
  const vault = new SystemVault(store);
  expect(await vault.check()).toBe("ready");
  expect(vault.state()).toBe("ready");
  expect(vault.reason()).toBe("");
  expect(await store.readAll()).toEqual([]);
});

test("no secret store: every call answers, nothing throws, the reason carries the code", async () => {
  const vault = new SystemVault(refused("ERR_SECURE_STORAGE_NOT_AVAILABLE"));

  expect(await vault.check()).toBe("unavailable");
  expect(vault.state()).toBe("unavailable");
  expect(await vault.save(IDENTITY, PASSWORD)).toBe(false);
  expect(await vault.load(IDENTITY)).toBeNull();
  expect(await vault.forget(IDENTITY)).toBe(false);
  expect(vault.reason()).toContain("ERR_SECURE_STORAGE_NOT_AVAILABLE");
  expect(vault.reason()).toContain("密钥库");
  // The reason is the code and a sentence; the password is nowhere in it.
  expect(vault.reason().includes(PASSWORD)).toBe(false);
});

test("a locked store is reported as locked, and still never throws", async () => {
  const vault = new SystemVault(refused("ERR_SECURE_STORAGE_LOCKED"));
  expect(await vault.check()).toBe("unavailable");
  expect(await vault.save(IDENTITY, PASSWORD)).toBe(false);
  expect(await vault.load(IDENTITY)).toBeNull();
  expect(vault.reason()).toContain("锁定");
  expect(vault.reason()).toContain("ERR_SECURE_STORAGE_LOCKED");
});

test("an absent key reads as null and forgetting it succeeds", async () => {
  const vault = new SystemVault(SecureStorage.memory());
  expect(await vault.load(IDENTITY)).toBeNull();
  expect(await vault.forget(IDENTITY)).toBe(true);
  expect(vault.state()).toBe("ready");
});

test("an empty password or identity is refused without touching the store", async () => {
  const store = SecureStorage.memory();
  const vault = new SystemVault(store);

  expect(await vault.save(IDENTITY, "")).toBe(false);
  expect(await vault.save("", PASSWORD)).toBe(false);
  expect(await vault.load("")).toBeNull();
  expect(await vault.forget("")).toBe(false);
  expect(await store.readAll()).toEqual([]);
});
