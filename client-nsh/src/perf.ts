// Timing lines for the real NAS, where a console is not there to read them. Every line
// also goes to the console (`nsh dev` shows it); on a packed build it goes to
// `<dataDir>/perf.log`, beside the heartbeat log. The file is capped, and a write that
// fails is ignored: a timing line must never slow or break the app.

import { readFile, writeFile } from "fs/promises";
import process from "process";

const DATA_DIR = process.dataDir ?? "";

/** Where the packed build's timings are written; empty where the app has no data dir. */
export const PERF_LOG_PATH = DATA_DIR === "" ? "" : `${DATA_DIR}/perf.log`;

/** Long enough for one sitting; old lines are cut first. */
const KEEP = 160_000;

let chain: Promise<void> = Promise.resolve();

export function perf(line: string): void {
  const text = `${new Date().toISOString().slice(11, 23)} ${line}`;
  console.log(`[perf] ${line}`);
  if (PERF_LOG_PATH === "") return;
  chain = chain.then(async () => {
    try {
      const previous = await readFile(PERF_LOG_PATH, "utf8").catch(() => "");
      const kept = previous.length > KEEP ? previous.slice(-KEEP / 2) : previous;
      await writeFile(PERF_LOG_PATH, `${kept}${text}\n`);
    } catch {
      // A full disk or a read-only folder: the app still works, only the log is lost.
    }
  });
}
