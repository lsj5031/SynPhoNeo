// Reads the NAS connection from nas.config.json next to the app.
// The file is gitignored, and it holds no password: the login asks for that.

import { readFile } from "fs/promises";

export interface NasConfig {
  /** DSM web address with its scheme and port, e.g. http://192.168.1.10:5000 */
  url: string;
  account: string;
  /** Photos per page; the grid loads one page at a time. */
  pageSize?: number;
  /** How many bytes of thumbnails to keep on disk (default 2 GB). */
  cacheBytes?: number;
}

/**
 * A file URL as a native path. NSH's `fileURLToPath` keeps a leading slash on Windows
 * (`/D:/app/App.tsx`), which the file APIs then cannot open, so the conversion is here.
 */
function nativePath(url: string): string {
  const withoutScheme = decodeURIComponent(url.replace(/^file:\/\//i, ""));
  return withoutScheme.replace(/^\/([A-Za-z]:)/, "$1");
}

export const CONFIG_PATH = nativePath(new URL("../nas.config.json", import.meta.url).href);

export const CONFIG_HINT =
  `在 ${CONFIG_PATH} 填好 NAS 地址与账号（可复制 nas.config.example.json），然后重启应用。`;

function requireString(source: Record<string, unknown>, key: string): string {
  const value = source[key];
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`配置缺少 ${key}`);
  }
  return value.trim();
}

/** Loads and validates the config. Never logs its values. */
export async function loadConfig(): Promise<NasConfig> {
  let raw: string;
  try {
    raw = await readFile(CONFIG_PATH, "utf8");
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`读不到配置文件 ${CONFIG_PATH}（${detail}）`);
  }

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

  return { url, account: requireString(source, "account"), pageSize, cacheBytes };
}
