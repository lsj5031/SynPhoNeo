// The month structure on disk: what it keeps, what it refuses to keep, and how a
// check of the newest month merges into it. No app and no NAS: the disk is a map.
import { expect, test } from "nsh/test";
import {
  datedOf,
  identityOf,
  mergeFrom,
  MonthStore,
  MONTHS_VERSION,
  parseStructure,
  spansOf,
  structureFrom,
  type MonthStructure,
} from "../src/months";
import type { MonthBucket } from "../src/synology";

const DAY = 86_400;
const AUG = Date.UTC(2026, 7, 1) / 1000; // 2026-08-01
const JUL = Date.UTC(2026, 6, 1) / 1000; // 2026-07-01

function bucket(year: number, month: number, count: number, from: number, to: number, days: number): MonthBucket {
  return { year, month, count, days, firstAt: from, lastAt: to };
}

const AUGUST = bucket(2026, 8, 10, AUG, AUG + 30 * DAY, 10);
const JULY = bucket(2026, 7, 90, JUL, JUL + 30 * DAY, 28);
const JULY_MONTH = { key: "2026-7", year: 2026, month: 7, count: 90, days: 28, firstAt: JUL, lastAt: JUL + 30 * DAY };

/** A disk that keeps the text in a map, so a test reads what was written. */
function memoryDisk() {
  const files = new Map<string, string>();
  return {
    files,
    disk: {
      async read(path: string) {
        return files.get(path) ?? null;
      },
      async write(path: string, text: string) {
        files.set(path, text);
      },
      async remove(path: string) {
        files.delete(path);
      },
    },
  };
}

function identity(account = "leo"): string {
  return identityOf("http://nas.example:5000", account);
}

test("a structure survives a round trip through the file", async () => {
  const { files, disk } = memoryDisk();
  const store = new MonthStore("/data/months.json", disk);
  const structure = structureFrom([AUGUST, JULY], 104, identity(), 1_700_000_000_000);

  await store.save(structure);
  const loaded = await store.load(identity());

  expect(loaded).toEqual(structure);
  expect(loaded?.months.map((month) => month.key)).toEqual(["2026-8", "2026-7"]);
  expect(loaded?.months[0]).toEqual({ key: "2026-8", year: 2026, month: 8, count: 10, days: 10, firstAt: AUG, lastAt: AUG + 30 * DAY });
  expect(files.get("/data/months.json")).toContain(`"version":${MONTHS_VERSION}`);
});

test("the file names the NAS by a hash, never by its address or account", async () => {
  const { disk } = memoryDisk();
  const store = new MonthStore("/data/months.json", disk);
  const file = identityOf("http://nas.example:5000", "leo");
  await store.save(structureFrom([AUGUST], 10, file, 1));

  expect(file).toMatch(/^[0-9a-f]{64}$/);
  expect(file).not.toContain("nas");
  expect(file).not.toContain("leo");
  expect(identityOf("http://nas.example:5000", "someone-else")).not.toBe(file);
});

test("a file from an older schema is dropped and rebuilt", async () => {
  const { files, disk } = memoryDisk();
  files.set("/data/months.json", JSON.stringify({ version: MONTHS_VERSION + 1, createdAt: 1, identity: identity(), total: 1, months: [] }));
  const store = new MonthStore("/data/months.json", disk);

  expect(await store.load(identity())).toBe(null);
  expect(files.has("/data/months.json")).toBe(false);
});

test("a damaged file is dropped instead of throwing", async () => {
  const { files, disk } = memoryDisk();
  files.set("/data/months.json", '{"version":1,"identity":"…", "months": [');
  const store = new MonthStore("/data/months.json", disk);

  expect(await store.load(identity())).toBe(null);
  expect(files.has("/data/months.json")).toBe(false);
  expect(parseStructure(null)).toBe(null);
  expect(parseStructure('{"version":1}')).toBe(null);
});

test("another account's file is dropped", async () => {
  const { files, disk } = memoryDisk();
  const store = new MonthStore("/data/months.json", disk);
  await store.save(structureFrom([AUGUST], 10, identity("leo"), 1));

  expect(await store.load(identity("someone-else"))).toBe(null);
  expect(files.has("/data/months.json")).toBe(false);
});

test("a photo added to the newest month is merged into the cache", () => {
  const base = structureFrom([AUGUST, JULY], 100, identity(), 1);
  const fresh = [bucket(2026, 8, 11, AUG, AUG + 30 * DAY, 10)];

  const merged = mergeFrom(base, fresh, 11, AUG, 2);

  expect(merged.total).toBe(101);
  expect(merged.months.map((month) => [month.key, month.count])).toEqual([
    ["2026-8", 11],
    ["2026-7", 90],
  ]);
  expect(merged.identity).toBe(base.identity);
  expect(merged.createdAt).toBe(2);
});

test("a photo deleted from the newest month is merged too", () => {
  const base = structureFrom([AUGUST, JULY], 100, identity(), 1);
  const fresh = [bucket(2026, 8, 9, AUG, AUG + 30 * DAY, 9)];

  const merged = mergeFrom(base, fresh, 9, AUG, 2);

  expect(merged.total).toBe(99);
  expect(merged.months[0].count).toBe(9);
  expect(merged.months[1].count).toBe(90);
});

test("a month that became empty is dropped, and a new month after it added", () => {
  const base = structureFrom([AUGUST, JULY], 100, identity(), 1);
  const september = bucket(2026, 9, 4, Date.UTC(2026, 8, 1) / 1000, Date.UTC(2026, 8, 2) / 1000, 1);

  // September is new; August lost everything, so the NAS reports no August at all.
  const merged = mergeFrom(base, [september], 4, AUG, 2);

  expect(merged.months.map((month) => month.key)).toEqual(["2026-9", "2026-7"]);
  expect(merged.total).toBe(94); // 100 − 10 (August) + 4 (September)
  expect(datedOf(merged)).toBe(94);
});

test("months older than the range are left exactly as they were", () => {
  const base = structureFrom([AUGUST, JULY], 100, identity(), 1);
  const merged = mergeFrom(base, [bucket(2026, 8, 10, AUG, AUG + 30 * DAY, 10)], 10, AUG, 2);

  const july = merged.months.find((month) => month.key === "2026-7");
  expect(july).toEqual(JULY_MONTH);
  expect(merged.total).toBe(100);
});

test("a NAS that answers the range with the whole library rebuilds the structure", () => {
  const base = structureFrom([AUGUST, JULY], 100, identity(), 1);
  // Both months came back, so both are replaced by the answer, not added to it.
  const merged = mergeFrom(base, [AUGUST, JULY], 100, AUG, 2);

  expect(merged.total).toBe(100);
  expect(merged.months).toHaveLength(2);
});

test("buckets become rows newest first, with no empty month", () => {
  const spans = spansOf([JULY, bucket(2026, 6, 0, 0, 0, 0), AUGUST]);
  expect(spans.map((month) => month.key)).toEqual(["2026-8", "2026-7"]);
  expect(spans[0].count).toBe(10);
});

test("an undated photo stays in the total across a merge", () => {
  // 96 counted by the NAS, 92 of them in months: 4 have no date.
  const base: MonthStructure = structureFrom([AUGUST, bucket(2026, 7, 82, JUL, JUL + 30 * DAY, 28)], 96, identity(), 1);
  const merged = mergeFrom(base, [bucket(2026, 8, 11, AUG, AUG + 30 * DAY, 10)], 11, AUG, 2);

  expect(merged.total - datedOf(merged)).toBe(4);
});
