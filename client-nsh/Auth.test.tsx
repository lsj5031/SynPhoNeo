import { expect, test } from "nsh/test";
import { SessionStore, type SessionDisk } from "./src/session";
import { AUTH_COPY, authErrorFor, loginParams } from "./src/synology";

test("login parameters keep the gateway's order: account, passwd, format, extras", () => {
  const keys = Object.keys(loginParams("me", "pw", { enable_device_token: "yes", device_name: "SynPhoNeo" }));
  expect(keys.join(",")).toBe("account,passwd,format,enable_device_token,device_name");
  expect(loginParams("me", "pw", {}).format).toBe("sid");
});

test("the copy table is the gateway's, and unknown codes are 502", () => {
  expect(AUTH_COPY[400]).toBe("账号或密码不对");
  expect(AUTH_COPY[401]).toBe("这个账号被停用了");
  expect(AUTH_COPY[402]).toBe("这个账号没有 Photos 权限");
  expect(AUTH_COPY[403]).toBe("需要两步验证码");
  expect(AUTH_COPY[404]).toBe("验证码不对");
  expect(AUTH_COPY[406]).toBe("这个账号强制两步验证，请填验证码");
  expect(AUTH_COPY[407]).toBe("这个 IP 被 NAS 封了，去 DSM 控制面板解封");

  expect(authErrorFor(403).status).toBe(403);
  expect(authErrorFor(404).message).toBe("验证码不对");
  expect(authErrorFor(999).status).toBe(502);
  expect(authErrorFor(999).message).toBe("登录失败，请稍后重试");
});

/** An in-memory disk: the same paths, no filesystem capabilities under test. */
function memoryDisk() {
  const files = new Map<string, Uint8Array>();
  const disk: SessionDisk & { raw: Map<string, Uint8Array> } = {
    raw: files,
    async read(path) {
      return files.get(path) ?? null;
    },
    async write(path, data) {
      files.set(path, data);
    },
    async remove(path) {
      files.delete(path);
    },
  };
  return disk;
}

test("a saved session comes back, and the did outlives the sid", async () => {
  const disk = memoryDisk();
  const store = new SessionStore("/data/session", "/data/session.key", disk);
  const now = Date.now();

  await store.save({
    url: "http://nas:5000",
    account: "me",
    sid: "SID-1",
    did: "DID-1",
    lastAccess: now,
    didAt: now,
  });

  // The snapshot is ciphertext: neither the sid nor the account appears in it.
  const blob = new TextDecoder().decode(disk.raw.get("/data/session")!);
  expect(blob.includes("SID-1")).toBe(false);
  expect(blob.includes("me")).toBe(false);

  const restored = await store.load();
  expect(restored?.sid).toBe("SID-1");
  expect(restored?.did).toBe("DID-1");

  // 119: the sid goes, the device token stays (no OTP next time).
  const dropped = await store.dropSession(restored!);
  expect(dropped.sid).toBe("");
  expect(dropped.did).toBe("DID-1");
  expect((await store.load())?.did).toBe("DID-1");
});

test("an idle session past 24 h keeps only the device token, and past 30 days nothing", async () => {
  const disk = memoryDisk();
  const store = new SessionStore("/data/session", "/data/session.key", disk);
  const day = 24 * 60 * 60 * 1000;

  await store.save({
    url: "http://nas:5000",
    account: "me",
    sid: "SID-1",
    did: "DID-1",
    lastAccess: Date.now() - 2 * day,
    didAt: Date.now() - 2 * day,
  });
  const stale = await store.load();
  expect(stale?.sid).toBe("");
  expect(stale?.did).toBe("DID-1");

  await store.save({
    url: "http://nas:5000",
    account: "me",
    sid: "SID-1",
    did: "DID-1",
    lastAccess: Date.now() - 40 * day,
    didAt: Date.now() - 40 * day,
  });
  const gone = await store.load();
  expect(gone?.sid).toBe("");
  expect(gone?.did).toBe(undefined);
});
