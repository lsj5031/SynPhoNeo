// Where the NAS connection lives. The app's own data directory first
// (%APPDATA%\com.example.synphoneo\nas.config.json), so a packaged app needs no
// project folder; a config next to the app from the old layout is read once and
// copied there. No password is stored: the login asks for that.

import { mkdir, readFile, rename, unlink, writeFile } from "fs/promises";
import process from "process";

/** A NAS and account this machine signed in to: what the login page's list shows. */
export interface RecentAccount {
  url: string;
  account: string;
}

/** How many remembered accounts the login list keeps. */
export const MAX_RECENT_ACCOUNTS = 8;

export interface NasConfig {
  /** DSM web address with its scheme and port, e.g. http://192.168.1.10:5000 */
  url: string;
  account: string;
  /** Photos per page; the grid loads one page at a time. */
  pageSize?: number;
  /** How many bytes of thumbnails to keep on disk (default 2 GB). */
  cacheBytes?: number;
  /**
   * The keep-alive interval the session last held, in minutes (5, 10, 20 or 40):
   * the next start begins there instead of 5. Written by the app, not the user.
   */
  keepAliveMinutes?: number;
  /**
   * Addresses and accounts that signed in before, newest first: the login page's
   * 「选择账号」 list. Two fields only — a password never goes here.
   */
  recentAccounts?: RecentAccount[];
}

/**
 * An address typed into a form, in the shape the app stores it. A host on its own
 * gets the scheme its port implies — DSM serves https on 5001 and 443, http
 * everywhere else — and a trailing slash goes. So `nas.local:5001` is understood,
 * and the form never answers a typed host with a rule about schemes.
 */
export function resolveAddress(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (trimmed === "") return "";
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  // Another scheme is left as typed, for the check to name it rather than guess.
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) return trimmed;
  const port = /:(\d+)$/.exec(trimmed)?.[1];
  const scheme = port === "5001" || port === "443" ? "https" : "http";
  return `${scheme}://${trimmed}`;
}

/**
 * A file URL as a native path. NSH's `fileURLToPath` keeps a leading slash on Windows
 * (`/D:/app/App.tsx`), which the file APIs then cannot open, so the conversion is here.
 */
function nativePath(url: string): string {
  const withoutScheme = decodeURIComponent(url.replace(/^file:\/\//i, ""));
  return withoutScheme.replace(/^\/([A-Za-z]:)/, "$1");
}

const DATA_DIR = process.dataDir ?? "";

/** The one place the app reads and writes it now. */
export const CONFIG_PATH = DATA_DIR === "" ? "" : `${DATA_DIR}/nas.config.json`;

/**
 * The old layout, read once and copied to the data directory: `nas.config.json`
 * beside the sources (`client-nsh/nas.config.json`) when the app runs from them,
 * and beside the app itself (`dist/SynPhoNeo/nas.config.json` in a package, one
 * directory above the bundle). A module URL that is not a file has none.
 */
const LEGACY_PATHS: string[] = !/^file:/i.test(import.meta.url)
  ? []
  : [
      nativePath(new URL("../nas.config.json", import.meta.url).href),
      // A package keeps its files together, but a config beside the exe is outside
      // what `fs` grants there: the packaged app asks for the address instead.
      ...(process.logFile === null ? [nativePath(new URL("../../nas.config.json", import.meta.url).href)] : []),
    ];

export const CONFIG_HINT = CONFIG_PATH === ""
  ? "重启应用后填一次 NAS 地址与账号。"
  : `配置存在 ${CONFIG_PATH}（地址与账号，不含密码）。`;

/** Thrown when nothing on this machine names a NAS: the app asks for one. */
export class ConfigMissingError extends Error {
  constructor() {
    super("还没有配置 NAS 地址与账号");
    this.name = "ConfigMissingError";
  }
}

function requireString(source: Record<string, unknown>, key: string): string {
  const value = source[key];
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`配置缺少 ${key}`);
  }
  return value.trim();
}

/** JSON text → a config, with the checks the app relies on. Never logs its values. */
export function parseConfig(raw: string): NasConfig {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("配置文件不是合法 JSON");
  }
  if (parsed === null || typeof parsed !== "object") {
    throw new Error("配置文件必须是 JSON 对象");
  }

  const source = parsed as Record<string, unknown>;
  const url = requireString(source, "url").replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(url)) {
    throw new Error("url 必须以 http:// 或 https:// 开头");
  }

  const pageSize = typeof source.pageSize === "number" && source.pageSize > 0
    ? Math.min(500, Math.floor(source.pageSize))
    : undefined;

  // Thumbnail cache ceiling (nas.config.json `cacheBytes`, in bytes); a missing
  // key or 0 leaves the 2 GB default.
  const cacheBytes = typeof source.cacheBytes === "number" && source.cacheBytes > 0
    ? Math.floor(source.cacheBytes)
    : undefined;

  // The keep-alive ceiling the last run held, on the ladder's own steps (5/10/20/40);
  // anything else is ignored and the ladder starts at the bottom.
  const keepAliveMinutes = [5, 10, 20, 40].includes(source.keepAliveMinutes as number)
    ? (source.keepAliveMinutes as number)
    : undefined;

  return {
    url,
    account: requireString(source, "account"),
    pageSize,
    cacheBytes,
    keepAliveMinutes,
    recentAccounts: parseRecents(source.recentAccounts),
  };
}

/** A config as the file holds it: what the first-run form writes. */
export function configText(config: NasConfig): string {
  const out: Record<string, unknown> = { url: config.url, account: config.account };
  if (config.pageSize !== undefined) out.pageSize = config.pageSize;
  if (config.cacheBytes !== undefined) out.cacheBytes = config.cacheBytes;
  if (config.keepAliveMinutes !== undefined) out.keepAliveMinutes = config.keepAliveMinutes;
  if (config.recentAccounts !== undefined && config.recentAccounts.length > 0) {
    out.recentAccounts = config.recentAccounts;
  }
  return `${JSON.stringify(out, null, 2)}\n`;
}

/**
 * The remembered accounts of a config, as the login list shows them: valid pairs
 * only, deduped by address and account (the newest of a repeat wins), at most
 * `MAX_RECENT_ACCOUNTS`, newest first.
 */
export function recentAccountsOf(config: NasConfig): RecentAccount[] {
  return parseRecents(config.recentAccounts) ?? [];
}

/**
 * A config that remembers `url` and `account` as the newest of its login list: the
 * same pair moves to the front instead of repeating, and the list stops at eight.
 * Nothing about a password is kept — this is two strings the form already shows.
 */
export function withRecentAccount(config: NasConfig, url: string, account: string): NasConfig {
  const head = parseRecents([{ url, account }]);
  if (head === undefined) return config;
  const [newest] = head;
  const rest = recentAccountsOf(config).filter(
    (entry) => entry.url !== newest.url || entry.account !== newest.account,
  );
  return { ...config, recentAccounts: [newest, ...rest].slice(0, MAX_RECENT_ACCOUNTS) };
}

/**
 * Raw JSON → the remembered accounts: each pair needs an http(s) address and a
 * non-empty account; anything else is dropped rather than failing the config. A
 * repeated pair keeps its newest place, and the list is cut at the ceiling.
 */
function parseRecents(raw: unknown): RecentAccount[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const seen = new Set<string>();
  const out: RecentAccount[] = [];
  for (const entry of raw) {
    if (entry === null || typeof entry !== "object") continue;
    const pair = entry as Record<string, unknown>;
    if (typeof pair.url !== "string" || typeof pair.account !== "string") continue;
    const url = pair.url.trim().replace(/\/+$/, "");
    const account = pair.account.trim();
    if (account === "" || !/^https?:\/\//i.test(url)) continue;
    const identity = `${url}\n${account}`;
    if (seen.has(identity)) continue;
    seen.add(identity);
    out.push({ url, account });
    if (out.length === MAX_RECENT_ACCOUNTS) break;
  }
  return out.length > 0 ? out : undefined;
}

/**
 * Writes the config where the app reads it (temp file then rename, so a crash
 * never leaves half a file). Throws when the app has no data directory.
 */
export async function saveConfig(config: NasConfig): Promise<void> {
  if (CONFIG_PATH === "") throw new Error("这个运行环境没有数据目录，存不了配置");
  const cut = Math.max(CONFIG_PATH.lastIndexOf("/"), CONFIG_PATH.lastIndexOf("\\"));
  if (cut > 0) await mkdir(CONFIG_PATH.slice(0, cut), { recursive: true });
  const temp = `${CONFIG_PATH}.tmp`;
  await writeFile(temp, configText(config));
  await rename(temp, CONFIG_PATH);
}

async function readText(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch {
    return null;
  }
}

/** Where a config was found: the app's own file, or the old layout's. */
export interface ConfigSource {
  config: NasConfig;
  path: string;
  /** It came from the old layout and has not been copied over yet. */
  legacy: boolean;
}

/** The config this machine has, without writing anything. */
export async function findConfig(): Promise<ConfigSource | null> {
  const candidates: string[] = [];
  if (CONFIG_PATH !== "") candidates.push(CONFIG_PATH);
  for (const path of LEGACY_PATHS) {
    if (!candidates.includes(path)) candidates.push(path);
  }
  for (const path of candidates) {
    const text = await readText(path);
    if (text === null) continue;
    return { config: parseConfig(text), path, legacy: path !== CONFIG_PATH };
  }
  return null;
}

/**
 * Loads the config, moving an old-layout one into the data directory on the way
 * (the old file stays where it is: nothing is deleted). Throws
 * `ConfigMissingError` when there is none, which the app answers with its form.
 */
export async function loadConfig(): Promise<NasConfig> {
  const found = await findConfig();
  if (found === null) throw new ConfigMissingError();
  if (!found.legacy) return found.config;

  try {
    await saveConfig(found.config);
  } catch {
    // Readable but not copyable (a read-only install): use it as it is.
  }
  return found.config;
}
