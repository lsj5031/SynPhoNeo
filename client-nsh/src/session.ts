// The gateway's session store (gateway/src/sessions.ts) for one desktop client: an
// AES-256-GCM snapshot in the app's data directory instead of a cookie + in-memory map.
// Layout mirrors the gateway's: iv(12) ‖ ciphertext ‖ auth tag, key = sha256 of a prefix and
// a secret. The gateway's secret comes from its config; here a random one is generated once
// and kept beside the snapshot, so the file is not plain text (it is not a vault: an app that
// can read the key can read the snapshot — the same trust level as the gateway's own file).

import { mkdir, readFile, rename, unlink, writeFile } from "fs/promises";
import { createHash, randomBytes } from "crypto";
import process from "process";

/** Sessions idle longer than this are dropped, as the gateway's default `maxAgeMs` (24 h). */
export const SESSION_MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** 「记住此设备」: the device token lasts 30 days, as the gateway's did cookie. */
export const DID_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

export interface StoredSession {
  /** The NAS this session belongs to; a changed config starts a new one. */
  url: string;
  account: string;
  sid: string;
  /** DSM's device token: it removes the OTP step, never the password. */
  did?: string;
  lastAccess: number;
  didAt?: number;
}

/** Where the snapshot lives. The real one is the filesystem; tests give it a map. */
export interface SessionDisk {
  read(path: string): Promise<Uint8Array | null>;
  write(path: string, data: Uint8Array): Promise<void>;
  remove(path: string): Promise<void>;
}

const DATA_DIR = process.dataDir ?? "";

export const SESSION_PATH = DATA_DIR === "" ? "" : `${DATA_DIR}/session`;
export const SESSION_KEY_PATH = DATA_DIR === "" ? "" : `${DATA_DIR}/session.key`;
export const HEARTBEAT_LOG_PATH = DATA_DIR === "" ? "" : `${DATA_DIR}/heartbeat.log`;

function parentOf(path: string): string {
  const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return cut <= 0 ? "." : path.slice(0, cut);
}

/** Temp file then rename, as the gateway flushes its store. */
const fileDisk: SessionDisk = {
  async read(path) {
    try {
      return new Uint8Array(await readFile(path));
    } catch {
      return null;
    }
  },
  async write(path, data) {
    await mkdir(parentOf(path), { recursive: true });
    const temp = `${path}.tmp`;
    await writeFile(temp, data);
    await rename(temp, path);
  },
  async remove(path) {
    try {
      await unlink(path);
    } catch {
      // Already gone.
    }
  },
};

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** The key type WebCrypto's encrypt/decrypt take, without importing a lib that NSH lacks. */
type AesKey = Parameters<typeof crypto.subtle.encrypt>[1];

function hexOf(bytes: Uint8Array): string {
  let out = "";
  for (const byte of bytes) out += byte.toString(16).padStart(2, "0");
  return out;
}

function looksValid(value: unknown): value is StoredSession {
  if (value === null || typeof value !== "object") return false;
  const s = value as Record<string, unknown>;
  return (
    typeof s.url === "string" &&
    typeof s.account === "string" &&
    typeof s.sid === "string" &&
    (s.sid !== "" || (typeof s.did === "string" && s.did !== "")) &&
    Number.isFinite(s.lastAccess) &&
    (s.did === undefined || typeof s.did === "string")
  );
}

export class SessionStore {
  constructor(
    private readonly file: string = SESSION_PATH,
    private readonly keyFile: string = SESSION_KEY_PATH,
    private readonly disk: SessionDisk = fileDisk,
  ) {}

  get persistent(): boolean {
    return this.file !== "";
  }

  /** The gateway's key derivation, over a per-install secret; null while there is no secret. */
  private async key(create: boolean): Promise<AesKey | null> {
    if (this.file === "" || this.keyFile === "") return null;
    const stored = await this.disk.read(this.keyFile);
    let secret = stored === null ? "" : decoder.decode(stored).trim();
    if (!/^[0-9a-f]{64}$/i.test(secret)) {
      if (!create) return null;
      secret = hexOf(randomBytes(32));
      await this.disk.write(this.keyFile, encoder.encode(secret));
    }
    const derived = createHash("sha256")
      .update("synphoneo-session-store:")
      .update(secret)
      .digest();
    return crypto.subtle.importKey("raw", new Uint8Array(derived), { name: "AES-GCM" }, false, [
      "encrypt",
      "decrypt",
    ]);
  }

  async load(): Promise<StoredSession | null> {
    if (this.file === "") return null;
    const raw = await this.disk.read(this.file);
    if (raw === null || raw.byteLength < 13) return null;
    const key = await this.key(false);
    if (key === null) return null;

    let parsed: unknown;
    try {
      const plain = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: raw.slice(0, 12) },
        key,
        raw.slice(12),
      );
      parsed = JSON.parse(decoder.decode(plain));
    } catch {
      // Tampered, or written with another key: as good as no session.
      return null;
    }
    if (!looksValid(parsed)) return null;

    if (Date.now() - parsed.lastAccess > SESSION_MAX_AGE_MS) {
      return this.expire(parsed);
    }
    return parsed;
  }

  /** The sid goes; the device token stays if its 30 days are not up (the gateway's did cookie). */
  private expire(session: StoredSession): StoredSession {
    const didAlive =
      session.did !== undefined &&
      session.didAt !== undefined &&
      Date.now() - session.didAt < DID_MAX_AGE_MS;
    return {
      ...session,
      sid: "",
      lastAccess: 0,
      did: didAlive ? session.did : undefined,
      didAt: didAlive ? session.didAt : undefined,
    };
  }

  async save(session: StoredSession): Promise<void> {
    if (this.file === "") return;
    const key = await this.key(true);
    if (key === null) return;

    const iv = new Uint8Array(randomBytes(12));
    const body = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv },
      key,
      encoder.encode(JSON.stringify(session)),
    );
    const blob = new Uint8Array(iv.byteLength + body.byteLength);
    blob.set(iv, 0);
    blob.set(new Uint8Array(body), iv.byteLength);
    await this.disk.write(this.file, blob);
  }

  /** A successful call moves the sliding expiry out, as the gateway's resolveSession does. */
  async touch(session: StoredSession): Promise<StoredSession> {
    const next: StoredSession = { ...session, lastAccess: Date.now() };
    await this.save(next);
    return next;
  }

  /** DSM dropped the session (119): drop the sid too, and keep what the did cookie would keep. */
  async dropSession(session: StoredSession): Promise<StoredSession> {
    const next = this.expire(session);
    await this.save(next);
    return next;
  }

  async clear(): Promise<void> {
    if (this.file === "") return;
    await this.disk.remove(this.file);
  }
}

/** One heartbeat observation per line; the README quotes these. */
export async function appendHeartbeat(line: string): Promise<void> {
  if (HEARTBEAT_LOG_PATH === "") return;
  try {
    const previous = (await fileDisk.read(HEARTBEAT_LOG_PATH)) ?? new Uint8Array();
    const next = new Uint8Array(previous.byteLength + line.length + 1);
    next.set(previous, 0);
    next.set(encoder.encode(`${line}\n`), previous.byteLength);
    await fileDisk.write(HEARTBEAT_LOG_PATH, next);
  } catch {
    // A log that cannot be written must not break the session.
  }
}
