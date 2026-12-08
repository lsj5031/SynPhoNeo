// The camera / lens / type options, kept between runs.
//
// The panel's slow part is not the option list — `Search.Filter list` answers that in
// one call — it is the number beside each option: the NAS reports no counts there, so
// every option costs its own `count_with_filter`. On the real library that is dozens of
// round trips before a panel is complete, which is what made the panel feel like it was
// fetching everything on open.
//
// The snapshot (the options of both dimensions and every count) is written beside
// months.json and read back on the next start, so the panel is populated at once; the
// NAS is then asked again in the background and the file is rewritten. Nothing in it
// names the user: the file is keyed by the same hash of address + account months.json
// uses, and carries no sid, did, password or address.

import process from "process";

import type { FacetNode } from "./filter";
import { fileDisk, type TextDisk } from "./remember";

/** Bumped when the shape below changes; an older file is thrown away and rebuilt. */
export const FACETS_VERSION = 1;

const DATA_DIR = process.dataDir ?? "";

/** Where the snapshot is written: the app data directory, beside months.json. */
export const FACETS_PATH = DATA_DIR === "" ? "" : `${DATA_DIR}/facets.json`;

/** How many options a panel shows before 「更多」; the rest are one press away. */
export const FACET_COLLAPSE = 8;

export type FacetSort = "count" | "name";

export type FacetCounts = Readonly<Record<string, number>>;

export interface FacetSnapshot {
  version: 1;
  /** sha256 of the NAS's address and the account (`identityOf`). */
  identity: string;
  /** When it was written, in ms. */
  createdAt: number;
  cameras: FacetNode[];
  lenses: FacetNode[];
  types: FacetNode[];
  /** `camera:180`, `lens:89@180`, `type:1` → what that option alone holds. */
  counts: FacetCounts;
}

/** A count's key: a lens is counted inside the camera that was chosen. */
export function cameraKey(id: number): string {
  return `camera:${id}`;
}
export function lensKey(id: number, cameraId?: number): string {
  return `lens:${id}@${cameraId ?? 0}`;
}
export function typeKey(id: number): string {
  return `type:${id}`;
}

function finiteInt(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && Math.floor(value) === value;
}

function looksLikeNode(value: unknown): value is FacetNode {
  if (value === null || typeof value !== "object") return false;
  const node = value as Record<string, unknown>;
  return finiteInt(node.id) && typeof node.name === "string";
}

/** JSON text → a snapshot this version can use, or null: never throws. */
export function parseFacets(raw: string | null): FacetSnapshot | null {
  if (raw === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== "object") return null;
  const file = parsed as Record<string, unknown>;
  if (file.version !== FACETS_VERSION) return null;
  if (typeof file.identity !== "string" || file.identity.length === 0) return null;
  if (!finiteInt(file.createdAt) || file.createdAt < 0) return null;
  if (!Array.isArray(file.cameras) || !file.cameras.every(looksLikeNode)) return null;
  if (!Array.isArray(file.lenses) || !file.lenses.every(looksLikeNode)) return null;
  if (!Array.isArray(file.types) || !file.types.every(looksLikeNode)) return null;
  if (file.counts === null || typeof file.counts !== "object" || Array.isArray(file.counts)) return null;
  const counts: Record<string, number> = {};
  for (const [key, value] of Object.entries(file.counts as Record<string, unknown>)) {
    if (finiteInt(value) && value >= 0) counts[key] = value;
  }
  return {
    version: FACETS_VERSION,
    identity: file.identity,
    createdAt: file.createdAt,
    cameras: file.cameras as FacetNode[],
    lenses: file.lenses as FacetNode[],
    types: file.types as FacetNode[],
    counts,
  };
}

/**
 * The file, for the app: an older schema, a damaged file or another NAS all read as
 * "no cache", and the file is removed so the next start does not trip over it again.
 */
export class FacetStore {
  constructor(
    private readonly file: string = FACETS_PATH,
    private readonly disk: TextDisk = fileDisk,
  ) {}

  get persistent(): boolean {
    return this.file !== "";
  }

  async load(identity: string): Promise<FacetSnapshot | null> {
    if (this.file === "") return null;
    const snapshot = parseFacets(await this.disk.read(this.file));
    if (snapshot === null || snapshot.identity !== identity) {
      await this.clear();
      return null;
    }
    return snapshot;
  }

  async save(snapshot: FacetSnapshot): Promise<void> {
    if (this.file === "") return;
    await this.disk.write(this.file, `${JSON.stringify(snapshot)}\n`);
  }

  async clear(): Promise<void> {
    if (this.file === "") return;
    await this.disk.remove(this.file);
  }
}

/** Counts descending, then name; an option counted 0 last. `name` sorts by name. */
export function sortFacets(
  nodes: readonly FacetNode[],
  counts: FacetCounts,
  keyOf: (node: FacetNode) => string,
  mode: FacetSort,
): FacetNode[] {
  const list = [...nodes];
  if (mode === "name") {
    list.sort((a, b) => a.name.localeCompare(b.name, "zh-Hans-CN"));
    return list;
  }
  list.sort((a, b) => {
    const left = counts[keyOf(a)] ?? -1;
    const right = counts[keyOf(b)] ?? -1;
    if (left !== right) return right - left;
    return a.name.localeCompare(b.name, "zh-Hans-CN");
  });
  return list;
}

/**
 * The brand a camera's name starts with: `Canon EOS R6` → `Canon`,
 * `NIKON Z 6` → `NIKON`. A name with one word is its own group.
 */
export function cameraBrand(name: string): string {
  const first = name.trim().split(/\s+/)[0] ?? "";
  return first === "" ? name : first;
}

/**
 * The options in the order the panel draws them: the chosen one first, then groups
 * by brand (newest-used groups first, a group's own options by count), and the tail
 * behind 「更多」 is what the caller collapses.
 */
export function groupedFacets(
  nodes: readonly FacetNode[],
  counts: FacetCounts,
  keyOf: (node: FacetNode) => string,
  mode: FacetSort,
  selected?: number,
): { title: string; items: FacetNode[] }[] {
  const sorted = sortFacets(nodes, counts, keyOf, mode);
  const groups = new Map<string, FacetNode[]>();
  for (const node of sorted) {
    const title = cameraBrand(node.name);
    const known = groups.get(title);
    if (known === undefined) groups.set(title, [node]);
    else known.push(node);
  }
  const out = [...groups.entries()].map(([title, items]) => ({ title, items }));
  // The group holding the chosen option comes first, then the biggest group.
  const rank = (group: { title: string; items: FacetNode[] }) => {
    if (selected !== undefined && group.items.some((node) => node.id === selected)) {
      return Number.POSITIVE_INFINITY;
    }
    return group.items.reduce((sum, node) => sum + (counts[keyOf(node)] ?? 0), 0);
  };
  out.sort((a, b) => rank(b) - rank(a) || a.title.localeCompare(b.title, "zh-Hans-CN"));
  return out;
}

/**
 * The groups as the panel draws them: at most `limit` options in total, in group order,
 * and how many were left out (the 「更多（+N）」 number). Expanded, nothing is cut.
 */
export function collapseGroups(
  groups: readonly { title: string; items: FacetNode[] }[],
  limit: number,
  expanded: boolean,
): { groups: { title: string; items: FacetNode[] }[]; hidden: number } {
  if (expanded) return { groups: groups.map((group) => ({ title: group.title, items: [...group.items] })), hidden: 0 };
  const out: { title: string; items: FacetNode[] }[] = [];
  let left = Math.max(0, limit);
  let hidden = 0;
  for (const group of groups) {
    if (left <= 0) {
      hidden += group.items.length;
      continue;
    }
    const keep = group.items.slice(0, left);
    hidden += group.items.length - keep.length;
    left -= keep.length;
    if (keep.length > 0) out.push({ title: group.title, items: keep });
  }
  return { groups: out, hidden };
}

/** The options whose name holds `query` (case-insensitive); all of them when empty. */
export function filterFacets(nodes: readonly FacetNode[], query: string): FacetNode[] {
  const needle = query.trim().toLowerCase();
  if (needle === "") return [...nodes];
  return nodes.filter((node) => node.name.toLowerCase().includes(needle));
}
