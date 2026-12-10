// The order a grid asks the NAS for. Probed on the real NAS, 2026-12-10
// (docs/api-probe.md §16): `sort_by=takentime` and `sort_by=filename` both take
// `asc` and `desc`; `size`, `mtime`, `create_time` and `default` answer code 120
// (`sort_by`, `condition`), so the app never offers them.
//
// The choice belongs to the view it was made in: the library keeps its own, each
// album keeps its own, and the grid groups by month only under a date sort.

export type SortKey = "takentime:desc" | "takentime:asc" | "filename:asc" | "filename:desc";

export const DEFAULT_SORT: SortKey = "takentime:desc";

export interface SortOption {
  key: SortKey;
  /** As a person says it, not as the API spells it. */
  label: string;
}

/** The four the NAS honours, in the order a person picks them. */
export const SORT_OPTIONS: readonly SortOption[] = [
  { key: "takentime:desc", label: "拍摄时间 · 新→旧" },
  { key: "takentime:asc", label: "拍摄时间 · 旧→新" },
  { key: "filename:asc", label: "文件名 · A→Z" },
  { key: "filename:desc", label: "文件名 · Z→A" },
];

export function isSortKey(value: unknown): value is SortKey {
  return typeof value === "string" && SORT_OPTIONS.some((option) => option.key === value);
}

export function sortLabel(sort: SortKey): string {
  return SORT_OPTIONS.find((option) => option.key === sort)?.label ?? SORT_OPTIONS[0].label;
}

/**
 * Only a date sort has months: under a file-name order a month header would name a
 * month the photos beside it are not in, so those grids are one flat run.
 */
export function byDate(sort: SortKey): boolean {
  return sort.startsWith("takentime:");
}

/** The two parameters `Browse.Item list` takes (docs/api-probe.md §14.3). */
export function sortParams(sort: SortKey): { sort_by: string; sort_direction: "asc" | "desc" } {
  const cut = sort.indexOf(":");
  return { sort_by: sort.slice(0, cut), sort_direction: sort.slice(cut + 1) === "asc" ? "asc" : "desc" };
}
