// The login page's remembered accounts, as the config holds them: two strings per pair,
// newest first, a repeat moves to the front, the list stops at eight, and nothing else
// about the login is kept.
import { expect, test } from "nsh/test";
import {
  configText,
  MAX_RECENT_ACCOUNTS,
  parseConfig,
  recentAccountsOf,
  withRecentAccount,
  type NasConfig,
} from "../src/config";

const BASE: NasConfig = { url: "http://nas.local:5000", account: "alpha" };

test("a login moves its pair to the front, without repeating it", () => {
  let config = withRecentAccount(BASE, "http://nas.local:5000", "alpha");
  config = withRecentAccount(config, "http://nas2.local:5001", "beta");
  config = withRecentAccount(config, "http://nas.local:5000", "alpha");

  expect(recentAccountsOf(config)).toEqual([
    { url: "http://nas.local:5000", account: "alpha" },
    { url: "http://nas2.local:5001", account: "beta" },
  ]);
});

test("the list keeps eight pairs, the newest, and drops the rest", () => {
  let config = BASE;
  for (let index = 0; index < 12; index++) {
    config = withRecentAccount(config, `http://nas${index}.local:5000`, `user${index}`);
  }
  const kept = recentAccountsOf(config);
  expect(kept.length).toBe(MAX_RECENT_ACCOUNTS);
  expect(kept[0]).toEqual({ url: "http://nas11.local:5000", account: "user11" });
  expect(kept[kept.length - 1]).toEqual({ url: "http://nas4.local:5000", account: "user4" });
});

test("the file keeps the pairs, drops broken ones, and never holds a password", () => {
  const text = configText({
    ...BASE,
    recentAccounts: [
      { url: "http://nas.local:5000/", account: " alpha " },
      { url: "not-a-url", account: "beta" },
      { url: "http://nas2.local:5001", account: "" },
      { url: "http://nas2.local:5001", account: "beta" },
    ],
  });
  const parsed = parseConfig(text);
  expect(recentAccountsOf(parsed)).toEqual([
    { url: "http://nas.local:5000", account: "alpha" },
    { url: "http://nas2.local:5001", account: "beta" },
  ]);
  expect(text).not.toContain("passwd");
  expect(text).not.toContain("password");
});
