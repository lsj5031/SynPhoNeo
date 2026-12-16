// The folder tree's model, kept out of the view: the NAS answers one level at a
// time (`Browse.Folder list id=<parent>`), so what is on screen is a flat list of
// rows built from the children already loaded and the folders that are open.
//
// Probed on the real NAS (docs/api-probe.md §9): a row carries `id`, `name` (the
// full path, `/2017/01`) and `parent`, and **no** `item_count` — a folder's number
// comes from `Browse.Item count_with_filter`, which counts recursively, exactly
// what selecting the folder shows.

import { folderDepth, type FolderNode } from "./filter";
import type { PhotoItem } from "./synology";

/** The root the NAS lists with `id=0`: the top-level folders (here: the years). */
export const FOLDER_ROOT = 0;

export interface TreeRow {
  node: FolderNode;
  /** 0 for a top-level folder, 1 for its children, and so on. */
  depth: number;
}

/** Newest-looking first: names are paths, so `/2026` sorts above `/2017`. */
export function sortFolders(nodes: readonly FolderNode[]): FolderNode[] {
  return [...nodes].sort((a, b) => b.name.localeCompare(a.name, "zh"));
}

/** The rows to draw: every loaded child, plus the children of open folders. */
export function visibleTreeRows(
  children: Readonly<Record<number, FolderNode[]>>,
  expanded: readonly number[],
  rootId: number = FOLDER_ROOT,
): TreeRow[] {
  const open = new Set(expanded);
  const rows: TreeRow[] = [];
  const walk = (parentId: number) => {
    for (const node of children[parentId] ?? []) {
      rows.push({ node, depth: folderDepth(node.name) });
      if (open.has(node.id)) walk(node.id);
    }
  };
  walk(rootId);
  return rows;
}

/** The folder with this path among a level's children, if it is one of them. */
export function folderNamed(nodes: readonly FolderNode[], name: string): FolderNode | undefined {
  return nodes.find((node) => node.name === name);
}

/** How a folder's own name reads in the interface: DSM's own `PhotoLibrary` is 照片库. */
export function folderDisplayName(leaf: string): string {
  return leaf === "PhotoLibrary" ? "照片库" : leaf;
}

/** A folder path in the interface's words: `/PhotoLibrary/2026` → `照片库 › 2026`. */
export function folderDisplayPath(path: string): string {
  const parts = path.split("/").filter((part) => part !== "");
  return parts.map(folderDisplayName).join(" › ");
}

/** Where a folder sits when rows share a name: its parent, or 根目录 at the top. */
export function folderParentLabel(path: string): string {
  const parts = path.split("/").filter((part) => part !== "");
  if (parts.length <= 1) return "根目录";
  return folderDisplayName(parts[parts.length - 2]);
}

/** What a row says to the right of its name. */
export function folderCountText(count: number | null, error: string): string {
  if (error !== "") return "读不到";
  if (count === null) return "…";
  return count === 0 ? "空" : `${count}`;
}

/**
 * Does this photo belong to the folder that was selected? The NAS filter is
 * recursive, and a row only says its own `folder_id`, so the client keeps the
 * folder's subtree ids from the levels it has loaded and checks against those.
 */
export function inFolder(item: PhotoItem, folderId: number, subtree: ReadonlySet<number>): boolean {
  if (item.folderId === undefined) return true;
  return item.folderId === folderId || subtree.has(item.folderId);
}

/** A folder's id and every descendant id the loaded levels know about. */
export function subtreeIds(
  children: Readonly<Record<number, FolderNode[]>>,
  folderId: number,
): Set<number> {
  const out = new Set<number>([folderId]);
  const walk = (id: number) => {
    for (const child of children[id] ?? []) {
      if (out.has(child.id)) continue;
      out.add(child.id);
      walk(child.id);
    }
  };
  walk(folderId);
  return out;
}
