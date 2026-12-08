// An in-memory TextDisk for the last-view store: the store's real home is the app
// data directory, which the test runtime cannot write to, so tests give it a map
// instead (same paths, same JSON).
import type { TextDisk } from "../../src/remember";

export function memoryTextDisk() {
  const files = new Map<string, string>();
  const disk: TextDisk & { files: Map<string, string> } = {
    files,
    async read(path) {
      return files.get(path) ?? null;
    },
    async write(path, text) {
      files.set(path, text);
    },
    async remove(path) {
      files.delete(path);
    },
  };
  return disk;
}
