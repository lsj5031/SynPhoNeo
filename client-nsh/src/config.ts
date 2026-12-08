// Where the NAS connection lives. The app's own data directory first
// (%APPDATA%\com.example.synphoneo\nas.config.json), so a packaged app needs no
// project folder; a config next to the app from the old layout is read once and
// copied there. No password is stored: the login asks for that.

import { mkdir, readFile, rename, unlink, writeFile } from "fs/promises";
import process from "process";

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

  return { url, account: requireString(source, "account"), pageSize, cacheBytes, keepAliveMinutes };
}

/** A config as the file holds it: what the first-run form writes. */
export function configText(config: NasConfig): string {
  const out: Record<string, unknown> = { url: config.url, account: config.account };
  if (config.pageSize !== undefined) out.pageSize = config.pageSize;
  if (config.cacheBytes !== undefined) out.cacheBytes = config.cacheBytes;
  if (config.keepAliveMinutes !== undefined) out.keepAliveMinutes = config.keepAliveMinutes;
  return `${JSON.stringify(out, null, 2)}\n`;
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
