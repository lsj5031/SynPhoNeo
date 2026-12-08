// An in-memory SessionDisk: the store's real home is the app data directory, which
// the test runtime cannot write to, so tests give it a map instead (same paths,
// same encryption, same expiry).
import type { SessionDisk } from "../../src/session";

export function memoryDisk() {
  const files = new Map<string, Uint8Array>();
  const disk: SessionDisk & { files: Map<string, Uint8Array> } = {
    files,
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
