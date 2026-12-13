// The app id changed once: `com.example.synphoneo` → `io.github.lsj5031.synphoneo`.
// The host names the data directory after the id, so the first start after the
// change finds an empty folder and the old one beside it. Copy what the old one
// holds, once, and leave the old folder as it was: a bad copy is recoverable.
import { exists as fileExists, mkdir, readFile, readdir, stat, writeFile } from "fs/promises";

/** The id the app shipped with before; its data directory is the new one's sibling. */
export const OLD_APP_ID = "com.example.synphoneo";

/** The app's own files, as the upgrade reads and copies them. Tests give it a map. */
export interface UpgradeDisk {
  readText(path: string): Promise<string | null>;
  exists(path: string): Promise<boolean>;
  list(path: string): Promise<{ name: string; dir: boolean }[]>;
  mkdir(path: string): Promise<void>;
  copy(from: string, to: string): Promise<void>;
}

/** The data directory the old id named: beside the new one, in the same parent. */
export function oldDataDir(dataDir: string): string {
  const cut = Math.max(dataDir.lastIndexOf("/"), dataDir.lastIndexOf("\\"));
  return cut <= 0 ? "" : `${dataDir.slice(0, cut)}/${OLD_APP_ID}`;
}

/** Nothing a person would miss: the thumbnail cache rebuilds, the log is history. */
const SKIPPED = new Set(["cache", "logs"]);

/** A write takes at most 8 MiB, so a bigger file is left behind rather than failing the start. */
const MAX_COPY_BYTES = 8 * 1024 * 1024;

const fileDisk: UpgradeDisk = {
  async readText(path) {
    try {
      return await readFile(path, "utf8");
    } catch {
      return null;
    }
  },
  async exists(path) {
    try {
      return await fileExists(path);
    } catch {
      return false;
    }
  },
  async list(path) {
    try {
      const entries = await readdir(path, { withFileTypes: true });
      return entries.map((entry) => ({ name: entry.name, dir: entry.isDirectory() }));
    } catch {
      return [];
    }
  },
  async mkdir(path) {
    await mkdir(path, { recursive: true });
  },
  async copy(from, to) {
    const info = await stat(from);
    if (info.size > MAX_COPY_BYTES) throw new Error(`${info.size} bytes`);
    await writeFile(to, await readFile(from));
  },
};

/**
 * One copy of the old data directory into the new one, for an install that the
 * id change would otherwise reset. It runs only while the new folder has no
 * config of its own and the old one has one, so a later start never copies
 * again and never overwrites newer state. Returns how many files it copied.
 */
export async function upgradeDataDir(
  dataDir: string,
  disk: UpgradeDisk = fileDisk,
  log: (line: string) => void = (line) => console.log(line),
): Promise<number> {
  if (dataDir === "") return 0;
  const oldDir = oldDataDir(dataDir);
  if (oldDir === "") return 0;
  if (!(await disk.exists(`${oldDir}/nas.config.json`))) return 0;
  if (await disk.exists(`${dataDir}/nas.config.json`)) return 0;

  let copied = 0;
  let left = 0;
  async function walk(from: string, to: string): Promise<void> {
    for (const entry of await disk.list(from)) {
      if (SKIPPED.has(entry.name)) continue;
      const source = `${from}/${entry.name}`;
      const target = `${to}/${entry.name}`;
      if (entry.dir) {
        await disk.mkdir(target);
        await walk(source, target);
        continue;
      }
      if (await disk.exists(target)) continue;
      try {
        await disk.copy(source, target);
        copied++;
      } catch {
        // One unreadable file must not cost the rest of the upgrade.
        left++;
      }
    }
  }

  await disk.mkdir(dataDir);
  await walk(oldDir, dataDir);
  log(
    `[upgrade] copied ${copied} files from ${oldDir} to ${dataDir}` +
      `${left === 0 ? "" : `, ${left} left behind`}; the old folder is as it was`,
  );
  return copied;
}
