// An in-memory CacheDisk for the thumbnail cache's model tests: same names, same
// temp-then-rename, and a way to make the rename fail so atomicity is testable.
import type { CacheDisk } from "../../src/thumbcache";

export function memoryCacheDisk() {
  const files = new Map<string, Uint8Array>();
  // The set-aside copy a clear parks here for its five seconds.
  const parked = new Map<string, Uint8Array>();
  const counters = { reads: 0, writes: 0, renames: 0, removes: 0 };
  const disk: CacheDisk & {
    files: Map<string, Uint8Array>;
    parked: Map<string, Uint8Array>;
    counters: typeof counters;
    failRename: boolean;
  } = {
    files,
    parked,
    counters,
    failRename: false,
    async read(name) {
      counters.reads += 1;
      const data = files.get(name);
      return data === undefined ? null : new Uint8Array(data);
    },
    async write(name, data) {
      counters.writes += 1;
      files.set(name, new Uint8Array(data));
    },
    async rename(from, to) {
      counters.renames += 1;
      if (disk.failRename) throw new Error("rename refused");
      const data = files.get(from);
      if (data === undefined) throw new Error(`missing ${from}`);
      files.set(to, data);
      files.delete(from);
    },
    async remove(name) {
      counters.removes += 1;
      files.delete(name);
    },
    async list() {
      return [...files.entries()].map(([name, data]) => ({ name, size: data.byteLength }));
    },
    async park() {
      parked.clear();
      for (const [name, data] of files) parked.set(name, data);
      files.clear();
      return {
        async restore() {
          for (const [name, data] of parked) files.set(name, data);
          parked.clear();
        },
        async discard() {
          parked.clear();
        },
      };
    },
    async sweep() {
      parked.clear();
    },
  };
  return disk;
}
