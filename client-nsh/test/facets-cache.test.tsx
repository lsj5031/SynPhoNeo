// The facet snapshot on disk, and the order the panel draws: what it keeps, what it
// throws away, and how a list of twenty cameras becomes eight options and a 更多.
// No app and no NAS: the disk is a map.
import { expect, test } from "nsh/test";
import {
  cameraBrand,
  collapseGroups,
  FacetStore,
  FACET_COLLAPSE,
  filterFacets,
  groupedFacets,
  parseFacets,
  sortFacets,
  type FacetSnapshot,
} from "../src/facets";
import type { FacetNode } from "../src/filter";

function textDisk() {
  const files = new Map<string, string>();
  return {
    files,
    async read(path: string) {
      return files.get(path) ?? null;
    },
    async write(path: string, text: string) {
      files.set(path, text);
    },
    async remove(path: string) {
      files.delete(path);
    },
  };
}

function node(id: number, name: string): FacetNode {
  return { id, name };
}

const CANONS = [node(180, "Canon EOS R6"), node(181, "Canon EOS 5D"), node(182, "Canon M50")];
const MIXED = [node(190, "X-T5"), node(191, "NIKON Z 6"), node(192, "Pixel 5"), ...CANONS];

const SNAPSHOT: FacetSnapshot = {
  version: 1,
  identity: "nas-and-account",
  createdAt: 1_700_000_000_000,
  cameras: MIXED,
  lenses: [node(89, "RF 24-70mm")],
  types: [node(0, "photo"), node(1, "video")],
  counts: { "camera:180": 60, "camera:190": 40, "lens:89@180": 12, "type:1": 20 },
};

test("a snapshot is read back for its own NAS, and dropped for another", async () => {
  const disk = textDisk();
  const store = new FacetStore("/data/facets.json", disk);

  await store.save(SNAPSHOT);
  const loaded = await store.load("nas-and-account");
  expect(loaded?.cameras).toHaveLength(6);
  expect(loaded?.counts["camera:180"]).toBe(60);
  expect(loaded?.createdAt).toBe(SNAPSHOT.createdAt);

  // Another NAS or account: the file is not this one's, and is removed rather than
  // left to be read again by mistake.
  expect(await store.load("someone-else")).toBeNull();
  expect(disk.files.has("/data/facets.json")).toBe(false);
});

test("a damaged or older file reads as no cache at all, never as an error", async () => {
  expect(parseFacets(null)).toBeNull();
  expect(parseFacets("not json")).toBeNull();
  expect(parseFacets(JSON.stringify({ ...SNAPSHOT, version: 0 }))).toBeNull();
  expect(parseFacets(JSON.stringify({ ...SNAPSHOT, cameras: [{ name: "no id" }] }))).toBeNull();
  // A count that is not a number is dropped; the rest of the snapshot still loads.
  const partial = parseFacets(
    JSON.stringify({ ...SNAPSHOT, counts: { "camera:180": 60, "camera:181": "lots" } }),
  );
  expect(partial?.counts).toEqual({ "camera:180": 60 });
});

test("by count first, or by name: the order the panel offers", () => {
  const counts = { "camera:180": 60, "camera:190": 40 };
  const byCount = sortFacets(MIXED, counts, (entry) => `camera:${entry.id}`, "count");
  expect(byCount[0]?.id).toBe(180);
  expect(byCount[1]?.id).toBe(190);
  // An option nobody counted (a lens of another camera, a facet the NAS left out)
  // goes last rather than first.
  expect(byCount[byCount.length - 1]?.name).toBe("Pixel 5");

  const byName = sortFacets(MIXED, counts, (entry) => `camera:${entry.id}`, "name");
  expect(byName.map((entry) => entry.name)).toEqual([
    "Canon EOS 5D",
    "Canon EOS R6",
    "Canon M50",
    "NIKON Z 6",
    "Pixel 5",
    "X-T5",
  ]);
});

test("cameras group by brand, and the chosen one's group comes first", () => {
  expect(cameraBrand("Canon EOS R6")).toBe("Canon");
  expect(cameraBrand("Pixel 5")).toBe("Pixel");
  expect(cameraBrand("Sony")).toBe("Sony");

  const counts = { "camera:192": 900, "camera:180": 60, "camera:190": 40 };
  const groups = groupedFacets(MIXED, counts, (entry) => `camera:${entry.id}`, "count");

  // Groups by how much they hold: Pixel's 900, then Canon's 60, then the rest.
  expect(groups[0]?.title).toBe("Pixel");
  const canon = groups.find((group) => group.title === "Canon");
  expect(canon?.items.map((entry) => entry.id)).toEqual([180, 181, 182]);

  // A chosen camera pulls its own group to the front, whatever its size.
  const chosen = groupedFacets(MIXED, counts, (entry) => `camera:${entry.id}`, "count", 191);
  expect(chosen[0]?.title).toBe("NIKON");
});

test("more than eight options collapse into 更多, and the chosen one is kept out", () => {
  const many: FacetNode[] = [];
  const counts: Record<string, number> = {};
  for (let id = 1; id <= 23; id++) {
    many.push(node(id, `Cam ${id}`));
    counts[`camera:${id}`] = 100 - id;
  }
  const groups = groupedFacets(many, counts, (entry) => `camera:${entry.id}`, "count");
  const limited = collapseGroups(groups, FACET_COLLAPSE, false);

  const shown = limited.groups.reduce((sum, group) => sum + group.items.length, 0);
  expect(shown).toBe(FACET_COLLAPSE);
  expect(limited.hidden).toBe(23 - FACET_COLLAPSE);
  // The most-used ones are the ones shown.
  expect(limited.groups[0]?.items[0]?.id).toBe(1);

  // Expanded: everything, nothing hidden.
  const all = collapseGroups(groups, FACET_COLLAPSE, true);
  expect(all.groups.reduce((sum, group) => sum + group.items.length, 0)).toBe(23);
  expect(all.hidden).toBe(0);
});

test("the search box narrows the options by name, ignoring case", () => {
  expect(filterFacets(MIXED, "").length).toBe(MIXED.length);
  expect(filterFacets(MIXED, "canon").map((entry) => entry.id)).toEqual([180, 181, 182]);
  expect(filterFacets(MIXED, "z 6").map((entry) => entry.id)).toEqual([191]);
  expect(filterFacets(MIXED, "nothing here")).toEqual([]);
});
