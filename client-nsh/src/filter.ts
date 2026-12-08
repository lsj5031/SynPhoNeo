// The filter model, kept free of views: what the bar holds and the official
// parameter spelling the NAS takes. Every rule here comes from the gateway's
// live-probed encoding (gateway/src/officialFilter.ts, API_MAP §5) and from this
// project's own probe on the real NAS (docs/api-probe.md):
//
//  - the date range is `time=[{"start_time":s,"end_time":s}]`, NOT time_start/time_end
//    (those two are silently ignored by this DSM build);
//  - the end day is inclusive, so `to` is sent as the last second of its day;
//  - folder_filter is recursive; album_id is ignored by the NAS and is not offered;
//  - a keyword switches every request to Search.Search and drops the other
//    conditions (gateway D3), because that API takes nothing else.

/**
 * 地点: WHERE the photos come from. It is a field of its own, beside `PhotoFilter`
 * (which only narrows): an album's list is its own list, and no filter turns it
 * back into the timeline's pages.
 *
 * `albums` without an `albumId` is the chooser; with one it is that album's grid.
 */
export type Place =
  | { kind: "timeline" }
  | { kind: "folder"; id: number; path: string }
  | { kind: "albums"; albumId?: number; name?: string };

export interface PhotoFilter {
  /** Seconds; the first second of the first wanted day. */
  from?: number;
  /** Seconds; the first second of the last wanted day (encoded as its end). */
  to?: number;
  /**
   * A folder id; the NAS reads it recursively, subfolders included. The app takes it
   * from the place (`Place.folder`), never from a chip — it is a parameter here.
   */
  folderId?: number;
  /** General tag ids. */
  tagIds: number[];
  /** One camera from `Search.Filter`'s `camera` facet (the NAS reads it as `camera=[id]`). */
  cameraId?: number;
  /** One lens from the same facet, already narrowed by the chosen camera. */
  lensId?: number;
  /** 0 photo, 1 video, from the `item_type` facet. */
  itemType?: number;
  /** Keywords only; empty means "not a keyword search". */
  keyword: string;
}

/** One option of a facet: `Search.Filter` sends `id` + `name`, the count we ask for. */
export interface FacetNode {
  id: number;
  name: string;
}

export interface FolderNode {
  id: number;
  /** The NAS reports the whole path, not just the segment: `/2017/01`. */
  name: string;
  /** The parent folder's id; 0 when the NAS did not say. */
  parentId: number;
}

export interface TagNode {
  id: number;
  name: string;
}

export const NO_FILTER: PhotoFilter = { tagIds: [], keyword: "" };

const DAY_SECONDS = 86_400;

/** Last second of the UTC day containing `seconds` (the NAS reads local time as UTC). */
export function endOfDay(seconds: number): number {
  return Math.floor(seconds / DAY_SECONDS) * DAY_SECONDS + (DAY_SECONDS - 1);
}

/** `"2024-06-01"` → its first second; null for anything that is not such a date. */
export function dayStart(text: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text.trim());
  if (match === null) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const ms = Date.UTC(year, month - 1, day);
  const date = new Date(ms);
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return Math.floor(ms / 1000);
}

/** `seconds` → `YYYY-MM-DD` in the same calendar the NAS reports. */
export function dayLabel(seconds: number): string {
  const date = new Date(seconds * 1000);
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${date.getUTCFullYear()}-${month}-${day}`;
}

export function isKeywordMode(filter: PhotoFilter): boolean {
  return filter.keyword.trim() !== "";
}

/** True when anything narrows the library (a keyword counts as narrowing). */
export function hasConditions(filter: PhotoFilter): boolean {
  return (
    filter.from !== undefined ||
    filter.to !== undefined ||
    filter.folderId !== undefined ||
    filter.cameraId !== undefined ||
    filter.lensId !== undefined ||
    filter.itemType !== undefined ||
    filter.tagIds.length > 0 ||
    isKeywordMode(filter)
  );
}

/**
 * The official `list_with_filter` / `count_with_filter` / `get_with_filter`
 * parameters. Empty in keyword mode: that path never sends filters.
 */
export function filterParams(filter: PhotoFilter): Record<string, string> {
  if (isKeywordMode(filter)) return {};
  const params: Record<string, string> = {};
  if (filter.from !== undefined || filter.to !== undefined) {
    const range: { start_time?: number; end_time?: number } = {};
    if (filter.from !== undefined) range.start_time = filter.from;
    if (filter.to !== undefined) range.end_time = endOfDay(filter.to);
    params.time = JSON.stringify([range]);
  }
  if (filter.folderId !== undefined) params.folder_filter = JSON.stringify([filter.folderId]);
  if (filter.tagIds.length > 0) params.general_tag = JSON.stringify([...filter.tagIds]);
  // The three dimensions `Search.Filter` advertises, in its own spelling
  // (probed 2026-12-08, docs/api-probe.md §10): arrays of ids, like the others.
  if (filter.cameraId !== undefined) params.camera = JSON.stringify([filter.cameraId]);
  if (filter.lensId !== undefined) params.lens = JSON.stringify([filter.lensId]);
  if (filter.itemType !== undefined) params.item_type = JSON.stringify([filter.itemType]);
  return params;
}

/** `"/2017/01"` → `"01"`: the part a tree row shows, indented by depth. */
export function folderLeaf(name: string): string {
  const parts = name.split("/").filter((part) => part !== "");
  return parts.length === 0 ? name : parts[parts.length - 1];
}

/** How deep a folder sits: `/2017` → 0, `/2017/01` → 1. */
export function folderDepth(name: string): number {
  return Math.max(0, name.split("/").filter((part) => part !== "").length - 1);
}

/** The paths above a folder, outermost first: `/2017/01` → `["/2017"]`. */
export function folderAncestors(name: string): string[] {
  const parts = name.split("/").filter((part) => part !== "");
  const out: string[] = [];
  for (let count = 1; count < parts.length; count++) out.push(`/${parts.slice(0, count).join("/")}`);
  return out;
}

/** The label a chip shows for the current filter, or "" when it is off. */
export function filterSummary(filter: PhotoFilter): string {
  const parts: string[] = [];
  if (filter.from !== undefined || filter.to !== undefined) {
    const from = filter.from === undefined ? "最早" : dayLabel(filter.from);
    const to = filter.to === undefined ? "最新" : dayLabel(filter.to);
    parts.push(`${from} … ${to}`);
  }
  if (filter.folderId !== undefined) parts.push(`文件夹 ${filter.folderId}`);
  if (filter.tagIds.length > 0) parts.push(`${filter.tagIds.length} 个标签`);
  if (filter.cameraId !== undefined) parts.push(`相机 ${filter.cameraId}`);
  if (filter.lensId !== undefined) parts.push(`镜头 ${filter.lensId}`);
  if (filter.itemType !== undefined) parts.push(filter.itemType === 1 ? "视频" : "照片");
  if (isKeywordMode(filter)) parts.push(`“${filter.keyword.trim()}”`);
  return parts.join(" · ");
}
